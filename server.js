
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2/promise');

const app = express();

app.use(cors());
app.use(express.json());

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'campus_events',
    waitForConnections: true,
    connectionLimit: 10,
    allowPublicKeyRetrieval: true
});

const JWT_SECRET = process.env.JWT_SECRET || 'please-change-this-secret';

const asyncRoute = fn => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

// ==============================
// AUTHENTICATION MIDDLEWARE
// ==============================

function auth(req, res, next) {
    const token = (req.headers.authorization || '')
        .replace(/^Bearer\s+/i, '');

    if (!token) {
        return res.status(401).json({
            success: false,
            message: 'Please log in first'
        });
    }

    try {
        req.user = jwt.verify(token, JWT_SECRET);
        next();
    } catch {
        return res.status(401).json({
            success: false,
            message: 'Invalid or expired token'
        });
    }
}

const role = type => (req, res, next) => {
    if (req.user?.role !== type) {
        return res.status(403).json({
            success: false,
            message: 'Access denied'
        });
    }
    next();
};

const sign = user => jwt.sign(
    {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role
    },
    JWT_SECRET,
    { expiresIn: '7d' }
);

function sendToken(res, user, status = 200) {
    res.status(status).json({
        success: true,
        token: sign(user),
        user
    });
}

// ==============================
// BASIC ROUTES
// ==============================

app.get('/', (req, res) => {
    res.json({
        success: true,
        message: 'CampusConnect API is running'
    });
});

app.get('/api/health', asyncRoute(async (req, res) => {
    await pool.query('SELECT 1');

    res.json({
        success: true,
        database: 'connected'
    });
}));

// ==============================
// STUDENT / FACULTY REGISTER
// ==============================

app.post('/api/auth/register', asyncRoute(async (req, res) => {
    const {
        name,
        email,
        password,
        department,
        year_of_study
    } = req.body;

    // Accept both frontend role labels.
    let accountRole = req.body.role || 'student';

    if (accountRole === 'faculty') {
        accountRole = 'organizer';
    }

    if (!name || !email || !password) {
        return res.status(400).json({
            success: false,
            message: 'Name, email and password are required'
        });
    }

    if (password.length < 6) {
        return res.status(400).json({
            success: false,
            message: 'Password must contain at least 6 characters'
        });
    }

    if (!['student', 'organizer'].includes(accountRole)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid account role'
        });
    }

    const table = accountRole === 'student'
        ? 'students'
        : 'organizers';

    const hash = await bcrypt.hash(password, 10);

    try {
        let result;

        if (accountRole === 'student') {
            [result] = await pool.execute(
                `INSERT INTO students
                (name,email,password_hash,department,year_of_study)
                VALUES (?,?,?,?,?)`,
                [
                    name.trim(),
                    email.trim().toLowerCase(),
                    hash,
                    department || null,
                    year_of_study || null
                ]
            );
        } else {
            [result] = await pool.execute(
                `INSERT INTO organizers
                (name,email,password_hash,department)
                VALUES (?,?,?,?)`,
                [
                    name.trim(),
                    email.trim().toLowerCase(),
                    hash,
                    department || null
                ]
            );
        }

        const user = {
            id: result.insertId,
            name: name.trim(),
            email: email.trim().toLowerCase(),
            role: accountRole
        };

        sendToken(res, user, 201);

    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({
                success: false,
                message: 'Email already registered'
            });
        }

        throw error;
    }
}));

// ==============================
// LOGIN - STUDENT / FACULTY / ADMIN
// ==============================

app.post('/api/auth/login', asyncRoute(async (req, res) => {
    const { email, password } = req.body;

    let accountRole = req.body.role || 'student';

    if (accountRole === 'faculty') {
        accountRole = 'organizer';
    }

    if (!email || !password) {
        return res.status(400).json({
            success: false,
            message: 'Email and password are required'
        });
    }

    const tables = {
        student: {
            table: 'students',
            id: 'student_id'
        },
        organizer: {
            table: 'organizers',
            id: 'organizer_id'
        },
        admin: {
            table: 'admins',
            id: 'admin_id'
        }
    };

    const selected = tables[accountRole];

    if (!selected) {
        return res.status(400).json({
            success: false,
            message: 'Invalid account role'
        });
    }

    const [rows] = await pool.execute(
        `SELECT ${selected.id} AS id,
                name,email,password_hash
         FROM ${selected.table}
         WHERE email = ?`,
        [email.trim().toLowerCase()]
    );

    if (
        !rows.length ||
        !(await bcrypt.compare(password, rows[0].password_hash))
    ) {
        return res.status(401).json({
            success: false,
            message: 'Incorrect email or password'
        });
    }

    const user = {
        id: rows[0].id,
        name: rows[0].name,
        email: rows[0].email,
        role: accountRole
    };

    sendToken(res, user);
}));

// ==============================
// EVENTS - STUDENT PUBLIC VIEW
// ==============================

app.get('/api/events', asyncRoute(async (req, res) => {
    const { search = '', category = '', date = '' } = req.query;

    let sql = `
        SELECT e.*,
        o.name AS organizer_name,
        (
            SELECT COUNT(*)
            FROM registrations r
            WHERE r.event_id = e.event_id
            AND r.status IN ('registered','attended')
        ) AS registered_count
        FROM events e
        JOIN organizers o
        ON o.organizer_id = e.organizer_id
        WHERE e.status = 'approved'
    `;

    const params = [];

    if (search) {
        sql += `
            AND (
                e.title LIKE ?
                OR e.description LIKE ?
                OR e.venue LIKE ?
            )
        `;

        const value = `%${search}%`;
        params.push(value, value, value);
    }

    if (category) {
        sql += ' AND e.category = ?';
        params.push(category);
    }

    if (date) {
        sql += ' AND e.event_date = ?';
        params.push(date);
    }

    sql += ' ORDER BY e.event_date, e.event_time';

    const [events] = await pool.execute(sql, params);

    res.json({
        success: true,
        events
    });
}));

app.get('/api/events/:id', asyncRoute(async (req, res) => {
    const [rows] = await pool.execute(
        `SELECT e.*, o.name AS organizer_name
         FROM events e
         JOIN organizers o ON o.organizer_id = e.organizer_id
         WHERE e.event_id = ?
         AND e.status = 'approved'`,
        [req.params.id]
    );

    if (!rows.length) {
        return res.status(404).json({
            success: false,
            message: 'Event not found'
        });
    }

    res.json({
        success: true,
        event: rows[0]
    });
}));

// ==============================
// FACULTY - CREATE EVENT
// ==============================

app.post(
    '/api/events',
    auth,
    role('organizer'),
    asyncRoute(async (req, res) => {
        const {
            title,
            description,
            category,
            event_date,
            event_time,
            venue,
            capacity = 100,
            fee = 0,
            registration_deadline,
            rules,
            latitude,
            longitude
        } = req.body;

        if (
            !title ||
            !description ||
            !category ||
            !event_date ||
            !event_time ||
            !venue
        ) {
            return res.status(400).json({
                success: false,
                message: 'Please fill all required event fields'
            });
        }

        if (Number(capacity) < 1 || Number(fee) < 0) {
            return res.status(400).json({
                success: false,
                message: 'Invalid capacity or fee'
            });
        }

        const [result] = await pool.execute(
            `INSERT INTO events
            (
                title,description,category,event_date,event_time,
                venue,capacity,fee,organizer_id,
                registration_deadline,rules,latitude,longitude
            )
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
                title,
                description,
                category,
                event_date,
                event_time,
                venue,
                Number(capacity),
                Number(fee),
                req.user.id,
                registration_deadline || null,
                rules || null,
                latitude || null,
                longitude || null
            ]
        );

        res.status(201).json({
            success: true,
            message: 'Event submitted for admin approval',
            event_id: result.insertId
        });
    })
);

// ==============================
// FACULTY - OWN EVENTS
// ==============================

app.get(
    '/api/organizer/events',
    auth,
    role('organizer'),
    asyncRoute(async (req, res) => {
        const [events] = await pool.execute(
            `SELECT e.*,
            (
                SELECT COUNT(*)
                FROM registrations r
                WHERE r.event_id = e.event_id
                AND r.status IN ('registered','attended')
            ) AS registered_count
            FROM events e
            WHERE e.organizer_id = ?
            ORDER BY e.created_at DESC`,
            [req.user.id]
        );

        res.json({
            success: true,
            events
        });
    })
);

// ==============================
// FACULTY - UPDATE EVENT
// ==============================

app.put(
    '/api/events/:id',
    auth,
    role('organizer'),
    asyncRoute(async (req, res) => {
        const {
            title,
            description,
            category,
            event_date,
            event_time,
            venue,
            capacity,
            fee,
            registration_deadline,
            rules,
            latitude,
            longitude
        } = req.body;

        if (
            !title ||
            !description ||
            !category ||
            !event_date ||
            !event_time ||
            !venue
        ) {
            return res.status(400).json({
                success: false,
                message: 'Please fill all required fields'
            });
        }

        const [result] = await pool.execute(
            `UPDATE events SET
            title = ?,
            description = ?,
            category = ?,
            event_date = ?,
            event_time = ?,
            venue = ?,
            capacity = ?,
            fee = ?,
            registration_deadline = ?,
            rules = ?,
            latitude = ?,
            longitude = ?,
            status = 'pending'
            WHERE event_id = ?
            AND organizer_id = ?`,
            [
                title,
                description,
                category,
                event_date,
                event_time,
                venue,
                Number(capacity),
                Number(fee),
                registration_deadline || null,
                rules || null,
                latitude || null,
                longitude || null,
                req.params.id,
                req.user.id
            ]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: 'Event not found or not yours'
            });
        }

        res.json({
            success: true,
            message: 'Event updated and sent for approval'
        });
    })
);

// ==============================
// FACULTY - DELETE EVENT
// ==============================

app.delete(
    '/api/events/:id',
    auth,
    role('organizer'),
    asyncRoute(async (req, res) => {
        const [result] = await pool.execute(
            `DELETE FROM events
             WHERE event_id = ?
             AND organizer_id = ?`,
            [req.params.id, req.user.id]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: 'Event not found or not yours'
            });
        }

        res.json({
            success: true,
            message: 'Event deleted'
        });
    })
);

// ==============================
// STUDENT - REGISTER FOR EVENT
// ==============================

app.post(
    '/api/events/:id/register',
    auth,
    role('student'),
    asyncRoute(async (req, res) => {
        const conn = await pool.getConnection();

        try {
            await conn.beginTransaction();

            const [events] = await conn.execute(
                `SELECT event_id,fee,capacity,status,
                        registration_deadline
                 FROM events
                 WHERE event_id = ?
                 FOR UPDATE`,
                [req.params.id]
            );

            if (!events.length || events[0].status !== 'approved') {
                await conn.rollback();

                return res.status(404).json({
                    success: false,
                    message: 'Event unavailable'
                });
            }

            const event = events[0];

            if (
                event.registration_deadline &&
                new Date(event.registration_deadline) < new Date()
            ) {
                await conn.rollback();

                return res.status(400).json({
                    success: false,
                    message: 'Registration deadline has passed'
                });
            }

            const [[count]] = await conn.execute(
                `SELECT COUNT(*) AS total
                 FROM registrations
                 WHERE event_id = ?
                 AND status IN ('registered','attended')`,
                [req.params.id]
            );

            if (count.total >= event.capacity) {
                await conn.rollback();

                return res.status(409).json({
                    success: false,
                    message: 'Event is full'
                });
            }

            const [registration] = await conn.execute(
                `INSERT INTO registrations (student_id,event_id)
                 VALUES (?,?)`,
                [req.user.id, req.params.id]
            );

            if (Number(event.fee) > 0) {
                await conn.execute(
                    `INSERT INTO payments
                    (
                        registration_id,amount,
                        payment_method,payment_status,transaction_ref
                    )
                    VALUES (?,?,'Demo','paid',?)`,
                    [
                        registration.insertId,
                        event.fee,
                        'DEMO-' + Date.now()
                    ]
                );
            }

            await conn.commit();

            res.status(201).json({
                success: true,
                message: Number(event.fee) > 0
                    ? 'Registered; demo payment recorded'
                    : 'Successfully registered',
                registration_id: registration.insertId
            });

        } catch (error) {
            await conn.rollback();

            if (error.code === 'ER_DUP_ENTRY') {
                return res.status(409).json({
                    success: false,
                    message: 'You are already registered'
                });
            }

            throw error;

        } finally {
            conn.release();
        }
    })
);

// ==============================
// STUDENT - MY REGISTRATIONS
// ==============================

app.get(
    '/api/my/registrations',
    auth,
    role('student'),
    asyncRoute(async (req, res) => {
        const [registrations] = await pool.execute(
            `SELECT
                r.registration_id,
                r.status AS registration_status,
                r.registration_date,
                e.*,
                p.payment_status,
                p.amount AS paid_amount
             FROM registrations r
             JOIN events e ON e.event_id = r.event_id
             LEFT JOIN payments p
                ON p.registration_id = r.registration_id
             WHERE r.student_id = ?
             ORDER BY r.registration_date DESC`,
            [req.user.id]
        );

        res.json({
            success: true,
            registrations
        });
    })
);

// ==============================
// STUDENT - CANCEL REGISTRATION
// ==============================

app.delete(
    '/api/registrations/:id',
    auth,
    role('student'),
    asyncRoute(async (req, res) => {
        const [result] = await pool.execute(
            `UPDATE registrations
             SET status = 'cancelled'
             WHERE registration_id = ?
             AND student_id = ?
             AND status = 'registered'`,
            [req.params.id, req.user.id]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: 'Registration not found'
            });
        }

        res.json({
            success: true,
            message: 'Registration cancelled'
        });
    })
);

// ==============================
// STUDENT - FEEDBACK
// ==============================

app.post(
    '/api/events/:id/feedback',
    auth,
    role('student'),
    asyncRoute(async (req, res) => {
        const { rating, comments = '' } = req.body;

        const value = Number(rating);

        if (!Number.isInteger(value) || value < 1 || value > 5) {
            return res.status(400).json({
                success: false,
                message: 'Rating must be between 1 and 5'
            });
        }

        const [registrations] = await pool.execute(
            `SELECT registration_id
             FROM registrations
             WHERE student_id = ?
             AND event_id = ?
             AND status IN ('registered','attended')`,
            [req.user.id, req.params.id]
        );

        if (!registrations.length) {
            return res.status(403).json({
                success: false,
                message: 'Register for the event before giving feedback'
            });
        }

        try {
            await pool.execute(
                `INSERT INTO feedback
                (student_id,event_id,rating,comments)
                VALUES (?,?,?,?)`,
                [req.user.id, req.params.id, value, comments]
            );

            res.status(201).json({
                success: true,
                message: 'Feedback submitted successfully'
            });

        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') {
                return res.status(409).json({
                    success: false,
                    message: 'Feedback already submitted'
                });
            }

            throw error;
        }
    })
);

// ==============================
// STUDENT - ACTIVITY PASSPORT
// ==============================

app.get(
    '/api/student/passport',
    auth,
    role('student'),
    asyncRoute(async (req, res) => {
        const [events] = await pool.execute(
            `SELECT
                e.event_id,
                e.title,
                e.category,
                e.event_date,
                e.venue,
                r.status AS registration_status
             FROM registrations r
             JOIN events e ON e.event_id = r.event_id
             WHERE r.student_id = ?
             AND r.status = 'attended'
             ORDER BY e.event_date DESC`,
            [req.user.id]
        );

        res.json({
            success: true,
            total_participated: events.length,
            events
        });
    })
);

// ==============================
// FACULTY - PARTICIPANTS
// ==============================

app.get(
    '/api/organizer/events/:id/participants',
    auth,
    role('organizer'),
    asyncRoute(async (req, res) => {
        const [owned] = await pool.execute(
            `SELECT event_id FROM events
             WHERE event_id = ?
             AND organizer_id = ?`,
            [req.params.id, req.user.id]
        );

        if (!owned.length) {
            return res.status(404).json({
                success: false,
                message: 'Event not found'
            });
        }

        const [participants] = await pool.execute(
            `SELECT
                r.registration_id,
                r.status,
                r.registration_date,
                s.student_id,
                s.name,
                s.email,
                s.department,
                s.year_of_study
             FROM registrations r
             JOIN students s ON s.student_id = r.student_id
             WHERE r.event_id = ?
             ORDER BY r.registration_date DESC`,
            [req.params.id]
        );

        res.json({
            success: true,
            participants
        });
    })
);

// ==============================
// FACULTY - MARK ATTENDANCE
// ==============================

app.put(
    '/api/organizer/attendance/:registrationId',
    auth,
    role('organizer'),
    asyncRoute(async (req, res) => {
        const status = req.body.status || 'attended';

        if (!['registered', 'attended'].includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid attendance status'
            });
        }

        const [result] = await pool.execute(
            `UPDATE registrations r
             JOIN events e ON e.event_id = r.event_id
             SET r.status = ?
             WHERE r.registration_id = ?
             AND e.organizer_id = ?`,
            [status, req.params.registrationId, req.user.id]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: 'Registration not found or not yours'
            });
        }

        res.json({
            success: true,
            message: status === 'attended'
                ? 'Attendance marked'
                : 'Attendance updated'
        });
    })
);

// ==============================
// FACULTY - FEEDBACK FOR OWN EVENTS
// ==============================

app.get(
    '/api/organizer/feedback',
    auth,
    role('organizer'),
    asyncRoute(async (req, res) => {
        const [feedback] = await pool.execute(
            `SELECT
                f.feedback_id,
                f.rating,
                f.comments,
                f.submitted_at,
                s.name AS student_name,
                e.title AS event_title,
                e.event_id
             FROM feedback f
             JOIN students s ON s.student_id = f.student_id
             JOIN events e ON e.event_id = f.event_id
             WHERE e.organizer_id = ?
             ORDER BY f.submitted_at DESC`,
            [req.user.id]
        );

        res.json({
            success: true,
            feedback
        });
    })
);

// ==============================
// FACULTY - REPORTS
// ==============================

app.get(
    '/api/organizer/reports',
    auth,
    role('organizer'),
    asyncRoute(async (req, res) => {
        const [reports] = await pool.execute(
            `SELECT
                e.event_id,
                e.title,
                e.status,
                (
                    SELECT COUNT(*)
                    FROM registrations r
                    WHERE r.event_id = e.event_id
                    AND r.status IN ('registered','attended')
                ) AS registrations,
                (
                    SELECT COUNT(*)
                    FROM registrations r
                    WHERE r.event_id = e.event_id
                    AND r.status = 'attended'
                ) AS attendance,
                (
                    SELECT COALESCE(SUM(p.amount),0)
                    FROM payments p
                    JOIN registrations r
                    ON r.registration_id = p.registration_id
                    WHERE r.event_id = e.event_id
                    AND p.payment_status = 'paid'
                ) AS revenue,
                (
                    SELECT ROUND(AVG(f.rating),2)
                    FROM feedback f
                    WHERE f.event_id = e.event_id
                ) AS average_rating
             FROM events e
             WHERE e.organizer_id = ?
             ORDER BY e.created_at DESC`,
            [req.user.id]
        );

        res.json({
            success: true,
            reports
        });
    })
);

// ==============================
// ADMIN - VIEW PENDING EVENTS
// ==============================

app.get(
    '/api/admin/events/pending',
    auth,
    role('admin'),
    asyncRoute(async (req, res) => {
        const [events] = await pool.execute(
            `SELECT e.*, o.name AS organizer_name,
                    o.email AS organizer_email
             FROM events e
             JOIN organizers o ON o.organizer_id = e.organizer_id
             WHERE e.status = 'pending'
             ORDER BY e.created_at ASC`
        );

        res.json({
            success: true,
            events
        });
    })
);

// ==============================
// ADMIN - APPROVE / REJECT EVENT
// ==============================

app.put(
    '/api/admin/events/:id/status',
    auth,
    role('admin'),
    asyncRoute(async (req, res) => {
        const { status } = req.body;

        if (!['approved', 'rejected'].includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Status must be approved or rejected'
            });
        }

        const [result] = await pool.execute(
            `UPDATE events
             SET status = ?
             WHERE event_id = ?
             AND status = 'pending'`,
            [status, req.params.id]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: 'Pending event not found'
            });
        }

        res.json({
            success: true,
            message: `Event ${status} successfully`
        });
    })
);

// ==============================
// ADMIN - VENUE LIST
// ==============================

app.get(
    '/api/admin/venues',
    auth,
    role('admin'),
    asyncRoute(async (req, res) => {
        const [venues] = await pool.execute(
            `SELECT * FROM venues ORDER BY venue_name`
        );

        res.json({
            success: true,
            venues
        });
    })
);

// ==============================
// VENUES - ACTIVE LIST FOR FACULTY
// ==============================

app.get(
    '/api/venues',
    auth,
    role('organizer'),
    asyncRoute(async (req, res) => {
        const [venues] = await pool.execute(
            `SELECT * FROM venues
             WHERE is_active = TRUE
             ORDER BY venue_name`
        );

        res.json({
            success: true,
            venues
        });
    })
);

// ==============================
// ADMIN - ADD VENUE
// ==============================

app.post(
    '/api/admin/venues',
    auth,
    role('admin'),
    asyncRoute(async (req, res) => {
        const {
            venue_name,
            location,
            capacity = 100,
            map_url
        } = req.body;

        if (!venue_name) {
            return res.status(400).json({
                success: false,
                message: 'Venue name is required'
            });
        }

        try {
            const [result] = await pool.execute(
                `INSERT INTO venues
                (venue_name,location,capacity,map_url)
                VALUES (?,?,?,?)`,
                [
                    venue_name.trim(),
                    location || null,
                    Number(capacity),
                    map_url || null
                ]
            );

            res.status(201).json({
                success: true,
                message: 'Venue added successfully',
                venue_id: result.insertId
            });

        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') {
                return res.status(409).json({
                    success: false,
                    message: 'Venue already exists'
                });
            }

            throw error;
        }
    })
);

// ==============================
// ADMIN - UPDATE VENUE
// ==============================

app.put(
    '/api/admin/venues/:id',
    auth,
    role('admin'),
    asyncRoute(async (req, res) => {
        const {
            venue_name,
            location,
            capacity,
            map_url,
            is_active
        } = req.body;

        const [result] = await pool.execute(
            `UPDATE venues SET
                venue_name = ?,
                location = ?,
                capacity = ?,
                map_url = ?,
                is_active = ?
             WHERE venue_id = ?`,
            [
                venue_name,
                location || null,
                Number(capacity),
                map_url || null,
                Boolean(is_active),
                req.params.id
            ]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: 'Venue not found'
            });
        }

        res.json({
            success: true,
            message: 'Venue updated successfully'
        });
    })
);

// ==============================
// ADMIN - DELETE VENUE
// ==============================

app.delete(
    '/api/admin/venues/:id',
    auth,
    role('admin'),
    asyncRoute(async (req, res) => {
        const [result] = await pool.execute(
            `DELETE FROM venues WHERE venue_id = ?`,
            [req.params.id]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: 'Venue not found'
            });
        }

        res.json({
            success: true,
            message: 'Venue deleted'
        });
    })
);

// ==============================
// ADMIN - VIEW USERS
// ==============================

app.get(
    '/api/admin/users',
    auth,
    role('admin'),
    asyncRoute(async (req, res) => {
        const [students] = await pool.execute(
            `SELECT student_id AS id, name, email,
                    department, 'student' AS role, created_at
             FROM students`
        );

        const [organizers] = await pool.execute(
            `SELECT organizer_id AS id, name, email,
                    department, 'organizer' AS role, created_at
             FROM organizers`
        );

        res.json({
            success: true,
            users: [...students, ...organizers]
        });
    })
);

// ==============================
// ADMIN - DELETE USER
// ==============================

app.delete(
    '/api/admin/users/:type/:id',
    auth,
    role('admin'),
    asyncRoute(async (req, res) => {
        const tables = {
            student: {
                table: 'students',
                id: 'student_id'
            },
            organizer: {
                table: 'organizers',
                id: 'organizer_id'
            }
        };

        const selected = tables[req.params.type];

        if (!selected) {
            return res.status(400).json({
                success: false,
                message: 'Invalid user type'
            });
        }

        const [result] = await pool.execute(
            `DELETE FROM ${selected.table}
             WHERE ${selected.id} = ?`,
            [req.params.id]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        res.json({
            success: true,
            message: 'User deleted successfully'
        });
    })
);

// ==============================
// ADMIN - OVERALL REPORTS
// ==============================

app.get(
    '/api/admin/reports',
    auth,
    role('admin'),
    asyncRoute(async (req, res) => {
        const [[students]] = await pool.execute(
            'SELECT COUNT(*) AS total FROM students'
        );

        const [[faculty]] = await pool.execute(
            'SELECT COUNT(*) AS total FROM organizers'
        );

        const [[events]] = await pool.execute(
            `SELECT
                COUNT(*) AS total,
                SUM(status = 'approved') AS approved,
                SUM(status = 'pending') AS pending,
                SUM(status = 'rejected') AS rejected
             FROM events`
        );

        const [[registrations]] = await pool.execute(
            `SELECT COUNT(*) AS total
             FROM registrations
             WHERE status IN ('registered','attended')`
        );

        const [[attendance]] = await pool.execute(
            `SELECT COUNT(*) AS total
             FROM registrations
             WHERE status = 'attended'`
        );

        const [[revenue]] = await pool.execute(
            `SELECT COALESCE(SUM(amount),0) AS total
             FROM payments
             WHERE payment_status = 'paid'`
        );

        res.json({
            success: true,
            reports: {
                students: students.total,
                faculty: faculty.total,
                events,
                registrations: registrations.total,
                attendance: attendance.total,
                revenue: revenue.total
            }
        });
    })
);

// ==============================
// ERROR HANDLING
// ==============================

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: 'API endpoint not found'
    });
});

app.use((error, req, res, next) => {
    console.error(error);

    res.status(500).json({
        success: false,
        message: error.code === 'ER_NO_SUCH_TABLE'
            ? 'A required database table is missing'
            : 'Server error',
        error: process.env.NODE_ENV === 'development'
            ? error.message
            : undefined
    });
});

// ==============================
// START SERVER
// ==============================

const PORT = process.env.PORT || 5000;

(async () => {
    try {
        await pool.query('SELECT 1');

        app.listen(PORT, () => {
            console.log(
                `CampusConnect API running at http://localhost:${PORT}`
            );
        });

    } catch (error) {
        console.error('Database connection failed:', error.message);
        process.exit(1);
    }
})();
