
// =============================================
// CAMPUSCONNECT - FRONTEND JAVASCRIPT
// =============================================

const API = 'http://localhost:5000/api';

let token = localStorage.getItem('cems_token') || '';
let user = null;
let authMode = 'login';
let facultyEvents = [];

try {
    user = JSON.parse(localStorage.getItem('cems_user') || 'null');
} catch {
    user = null;
}

// =============================================
// HELPER FUNCTIONS
// =============================================

const $ = id => document.getElementById(id);

function esc(value = '') {
    return String(value).replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[char]));
}

function formatDate(value) {
    if (!value) return '';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return String(value);
    }

    return date.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
    });
}

function toast(message) {
    const element = $('toast');

    element.textContent = message;
    element.classList.add('show');

    setTimeout(() => {
        element.classList.remove('show');
    }, 3000);
}

function updateUser() {
    $('userLabel').textContent = user
        ? `${user.name} (${user.role === 'organizer' ? 'Faculty' : user.role})`
        : 'Guest';

    $('logoutBtn').hidden = !user;
}

function saveUser(data) {
    token = data.token;
    user = data.user;

    localStorage.setItem('cems_token', token);
    localStorage.setItem('cems_user', JSON.stringify(user));

    updateUser();
}

// =============================================
// API HELPER
// =============================================

async function api(path, options = {}) {
    const response = await fetch(API + path, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(options.headers || {})
        }
    });

    const data = await response.json().catch(() => ({
        success: false,
        message: 'Invalid server response.'
    }));

    if (!response.ok) {
        if (response.status === 401) {
            token = '';
            user = null;

            localStorage.removeItem('cems_token');
            localStorage.removeItem('cems_user');

            updateUser();
            showLoginPage();
        }

        throw new Error(data.message || 'Something went wrong.');
    }

    return data;
}

// =============================================
// PAGE NAVIGATION
// =============================================

function showLoginPage() {
    $('authScreen').hidden = false;
    $('appScreen').hidden = true;
}

function showDashboard() {
    $('authScreen').hidden = true;
    $('appScreen').hidden = false;

    $('studentDashboard').hidden = true;
    $('facultyDashboard').hidden = true;
    $('adminDashboard').hidden = true;

    if (!user) {
        showLoginPage();
        return;
    }

    if (user.role === 'student') {
        $('studentDashboard').hidden = false;
    } else if (user.role === 'organizer') {
        $('facultyDashboard').hidden = false;
    } else if (user.role === 'admin') {
        $('adminDashboard').hidden = false;
    } else {
        showLoginPage();
        return;
    }

    updateUser();
}

// =============================================
// LOGIN / REGISTRATION MODE
// =============================================

function switchAuth(mode) {
    authMode = mode;

    document.querySelectorAll('[data-auth]').forEach(button => {
        button.classList.toggle(
            'active',
            button.dataset.auth === mode
        );
    });

    $('registerFields').hidden = mode !== 'register';
    $('loginRoleContainer').hidden = mode !== 'login';

    $('authSubmit').textContent =
        mode === 'register' ? 'Create Account →' : 'Login →';

    $('authMessage').textContent = '';

    const isRegister = mode === 'register';
    const isStudent = $('accountRole').value === 'student';

    $('authName').required = isRegister;
    $('authDepartment').required = isRegister;
    $('authYear').required = isRegister && isStudent;

    $('studentFields').hidden = !isStudent;
}

document.querySelectorAll('[data-auth]').forEach(button => {
    button.addEventListener('click', () => {
        switchAuth(button.dataset.auth);
    });
});

$('accountRole').addEventListener('change', () => {
    const isStudent = $('accountRole').value === 'student';

    $('studentFields').hidden = !isStudent;
    $('authYear').required =
        authMode === 'register' && isStudent;
});

// =============================================
// LOGIN AND REGISTRATION SUBMISSION
// =============================================

$('authForm').addEventListener('submit', async event => {
    event.preventDefault();

    const email = $('authEmail').value.trim();
    const password = $('authPassword').value;

    if (!email || !password) {
        $('authMessage').textContent =
            'Email and password are required.';
        return;
    }

    const payload = {
        email,
        password
    };

    if (authMode === 'login') {
        payload.role = $('loginRole').value;
    } else {
        payload.name = $('authName').value.trim();
        payload.role = $('accountRole').value;
        payload.department = $('authDepartment').value.trim();

        if (!payload.name || !payload.department) {
            $('authMessage').textContent =
                'Please complete all required fields.';
            return;
        }

        if (payload.role === 'student') {
            if (!$('authYear').value) {
                $('authMessage').textContent =
                    'Please select your year of study.';
                return;
            }

            payload.year_of_study = Number($('authYear').value);
        }
    }

    $('authSubmit').disabled = true;
    $('authMessage').textContent = 'Please wait...';

    try {
        const result = await api(`/auth/${authMode}`, {
            method: 'POST',
            body: JSON.stringify(payload)
        });

        if (!result.token || !result.user) {
            throw new Error('Login response is missing user information.');
        }

        saveUser(result);
        showDashboard();

        $('authForm').reset();
        switchAuth('login');

        toast(`Welcome ${user.name}!`);

        await loadDashboard();

    } catch (error) {
        $('authMessage').textContent = error.message;
    } finally {
        $('authSubmit').disabled = false;
    }
});

// =============================================
// ADMIN LOGIN SHORTCUT
// =============================================

$('adminLoginLink').addEventListener('click', () => {
    switchAuth('login');
    $('loginRole').value = 'admin';
    $('authEmail').focus();
});

// =============================================
// LOGOUT
// =============================================

$('logoutBtn').addEventListener('click', () => {
    token = '';
    user = null;

    localStorage.removeItem('cems_token');
    localStorage.removeItem('cems_user');

    $('authForm').reset();

    updateUser();
    switchAuth('login');
    showLoginPage();

    toast('Logged out successfully.');
});

// =============================================
// DASHBOARD NAVIGATION
// =============================================

document.querySelectorAll('.dashboard-nav [data-target]')
    .forEach(button => {
        button.addEventListener('click', () => {
            const target = $(button.dataset.target);

            if (target) {
                target.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start'
                });
            }
        });
    });

// =============================================
// LOAD DASHBOARD DATA
// =============================================

async function loadDashboard() {
    if (!user) return;

    if (user.role === 'student') {
        await loadEvents();
        await loadRegistrations();
        await loadFeedbackEvents();
        await loadPassport();
    }

    if (user.role === 'organizer') {
        await loadFacultyVenues();
        await loadFacultyEvents();
        await loadFacultyReports();
    }

    if (user.role === 'admin') {
        await loadApprovals();
        await loadUsers();
        await loadVenues();
        await loadAdminReports();
    }
}

// =============================================
// STUDENT - LOAD EVENTS
// =============================================

async function loadEvents() {
    const container = $('eventGrid');

    container.innerHTML = '<p>Loading events...</p>';

    const search = encodeURIComponent(
        $('searchInput').value.trim()
    );

    const category = encodeURIComponent(
        $('categoryFilter').value
    );

    const date = encodeURIComponent(
        $('dateFilter').value
    );

    try {
        const result = await api(
            `/events?search=${search}&category=${category}&date=${date}`
        );

        const events = result.events || [];

        if (!events.length) {
            container.innerHTML = '<p>No approved events found.</p>';
            return;
        }

        container.innerHTML = events.map(event => {
            const registered = Number(event.registered_count || 0);
            const capacity = Number(event.capacity || 0);
            const full = capacity > 0 && registered >= capacity;

            let buttonText = 'Login to register';
            let disabled = full;

            if (user?.role === 'student') {
                buttonText = full ? 'Event Full' : 'Register Now';
            } else if (user) {
                buttonText = 'Student login required';
                disabled = true;
            }

            return `
                <article class="event-card">

                    <span class="event-tag">
                        ${esc(event.category)}
                    </span>

                    <h3>${esc(event.title)}</h3>

                    <p>${esc(event.description)}</p>

                    <div class="event-meta">

                        <span>📅 ${formatDate(event.event_date)}</span>

                        <span>
                            🕒 ${esc(String(event.event_time || '').slice(0, 5))}
                        </span>

                        <span>📍 ${esc(event.venue)}</span>

                        <span>
                            👥 ${registered}/${capacity} registered
                        </span>

                        <span>
                            ₹${Number(event.fee || 0).toFixed(2)}
                        </span>

                    </div>

                    <button
                        type="button"
                        class="primary-btn register-btn"
                        data-id="${event.event_id}"
                        ${disabled ? 'disabled' : ''}
                    >
                        ${buttonText}
                    </button>

                </article>
            `;
        }).join('');

        container.querySelectorAll('.register-btn')
            .forEach(button => {
                button.addEventListener('click', () => {
                    registerEvent(button.dataset.id);
                });
            });

    } catch (error) {
        container.innerHTML = `<p>${esc(error.message)}</p>`;
    }
}

// =============================================
// STUDENT - REGISTER FOR EVENT
// =============================================

async function registerEvent(eventId) {
    if (!user) {
        showLoginPage();
        $('loginRole').value = 'student';
        toast('Please login as a student.');
        return;
    }

    if (user.role !== 'student') {
        toast('Only students can register for events.');
        return;
    }

    if (!confirm('Do you want to register for this event?')) {
        return;
    }

    try {
        const result = await api(`/events/${eventId}/register`, {
            method: 'POST',
            body: JSON.stringify({})
        });

        toast(result.message || 'Registration successful.');

        await loadEvents();
        await loadRegistrations();

    } catch (error) {
        toast(error.message);
    }
}

// =============================================
// STUDENT - MY REGISTRATIONS
// =============================================

async function loadRegistrations() {
    const container = $('myRegistrations');

    if (!user || user.role !== 'student') {
        container.textContent = 'Login as a student to view registrations.';
        return;
    }

    container.innerHTML = '<p>Loading registrations...</p>';

    try {
        const result = await api('/my/registrations');
        const registrations = result.registrations || [];

        if (!registrations.length) {
            container.innerHTML = '<p>No registrations yet.</p>';
            return;
        }

        container.innerHTML = registrations.map(reg => `
            <div class="registration-row">

                <div>
                    <strong>${esc(reg.title)}</strong>

                    <small>
                        ${formatDate(reg.event_date)}
                        · ${esc(reg.venue)}
                        · ${esc(reg.registration_status)}
                    </small>
                </div>

                ${
                    reg.registration_status === 'registered'
                    ? `
                        <button
                            type="button"
                            class="outline-btn cancel-reg"
                            data-id="${reg.registration_id}"
                        >
                            Cancel
                        </button>
                    `
                    : ''
                }

            </div>
        `).join('');

        container.querySelectorAll('.cancel-reg')
            .forEach(button => {
                button.addEventListener('click', async () => {
                    if (!confirm('Cancel this registration?')) return;

                    try {
                        const result = await api(
                            `/registrations/${button.dataset.id}`,
                            { method: 'DELETE' }
                        );

                        toast(result.message || 'Registration cancelled.');

                        await loadRegistrations();
                        await loadEvents();

                    } catch (error) {
                        toast(error.message);
                    }
                });
            });

    } catch (error) {
        container.innerHTML = `<p>${esc(error.message)}</p>`;
    }
}

$('refreshRegs').addEventListener('click', loadRegistrations);

// =============================================
// STUDENT - FEEDBACK EVENT LIST
// =============================================

async function loadFeedbackEvents() {
    if (!user || user.role !== 'student') return;

    try {
        const result = await api('/my/registrations');
        const select = $('feedbackEvent');

        select.innerHTML = '<option value="">Select an event</option>';

        (result.registrations || [])
            .filter(reg =>
                ['registered', 'attended'].includes(reg.registration_status)
            )
            .forEach(reg => {
                const option = document.createElement('option');

                option.value = reg.event_id;
                option.textContent = reg.title;

                select.appendChild(option);
            });

    } catch (error) {
        console.error('Feedback event loading error:', error);
    }
}

// =============================================
// STUDENT - SUBMIT FEEDBACK
// =============================================

$('feedbackForm').addEventListener('submit', async event => {
    event.preventDefault();

    const eventId = $('feedbackEvent').value;
    const rating = $('feedbackRating').value;
    const comments = $('feedbackComments').value.trim();

    if (!eventId || !rating) {
        $('feedbackMessage').textContent =
            'Please select an event and rating.';
        return;
    }

    try {
        const result = await api(`/events/${eventId}/feedback`, {
            method: 'POST',
            body: JSON.stringify({
                rating: Number(rating),
                comments
            })
        });

        $('feedbackMessage').textContent =
            result.message || 'Feedback submitted successfully.';

        $('feedbackForm').reset();

    } catch (error) {
        $('feedbackMessage').textContent = error.message;
    }
});

// =============================================
// STUDENT - ACTIVITY PASSPORT
// =============================================

async function loadPassport() {
    if (!user || user.role !== 'student') return;

    const container = $('passportContent');

    container.innerHTML = '<p>Loading Activity Passport...</p>';

    try {
        const result = await api('/student/passport');

        const events = result.events || [];

        container.innerHTML = `
            <div class="form-card">

                <h3>Campus Activity Passport</h3>

                <p>
                    Total events attended:
                    <strong>${Number(result.total_participated || 0)}</strong>
                </p>

                ${
                    events.length
                    ? events.map(event => `
                        <div class="registration-row">
                            <div>
                                <strong>${esc(event.title)}</strong>
                                <small>
                                    ${formatDate(event.event_date)}
                                    · ${esc(event.venue)}
                                </small>
                            </div>
                        </div>
                    `).join('')
                    : '<p>No completed participation records yet.</p>'
                }

            </div>
        `;

    } catch (error) {
        container.innerHTML = `<p>${esc(error.message)}</p>`;
    }
}

// =============================================
// FACULTY - LOAD VENUES
// =============================================

async function loadFacultyVenues() {
    try {
        const result = await api('/venues');
        const select = $('eventVenue');

        select.innerHTML = '<option value="">Select venue</option>';

        (result.venues || []).forEach(venue => {
            const option = document.createElement('option');

            option.value = venue.venue_name;
            option.textContent = venue.venue_name;

            select.appendChild(option);
        });

    } catch (error) {
        $('eventMessage').textContent =
            'Could not load venues: ' + error.message;
    }
}

// =============================================
// FACULTY - CREATE EVENT
// =============================================

$('eventForm').addEventListener('submit', async event => {
    event.preventDefault();

    if (!user || user.role !== 'organizer') {
        $('eventMessage').textContent =
            'Please login as Faculty.';
        return;
    }

    const payload = {
        title: $('eventTitle').value.trim(),
        description: $('eventDescription').value.trim(),
        category: $('eventCategory').value,
        venue: $('eventVenue').value,
        event_date: $('eventDate').value,
        event_time: $('eventTime').value,
        registration_deadline: $('registrationDeadline').value
            ? $('registrationDeadline').value.replace('T', ' ') + ':00'
            : null,
        capacity: Number($('eventCapacity').value),
        fee: Number($('eventFee').value),
        rules: $('eventRules').value.trim()
    };

    try {
        const result = await api('/events', {
            method: 'POST',
            body: JSON.stringify(payload)
        });

        $('eventMessage').textContent =
            result.message || 'Event submitted for approval.';

        $('eventForm').reset();

        $('event_id').value = '';

        toast(result.message || 'Event submitted.');

        await loadFacultyEvents();

    } catch (error) {
        $('eventMessage').textContent = error.message;
    }
});

// =============================================
// FACULTY - LOAD OWN EVENTS
// =============================================

async function loadFacultyEvents() {
    if (!user || user.role !== 'organizer') return;

    try {
        const result = await api('/organizer/events');

        facultyEvents = result.events || [];

        const container = $('participantsList');

        if (!facultyEvents.length) {
            container.innerHTML = '<p>No events created yet.</p>';
            return;
        }

        container.innerHTML = `
            <label for="facultyEventSelect">
                Select your event
            </label>

            <select id="facultyEventSelect">
                <option value="">Select event</option>

                ${facultyEvents.map(event => `
                    <option value="${event.event_id}">
                        ${esc(event.title)} (${esc(event.status)})
                    </option>
                `).join('')}

            </select>

            <button
                type="button"
                id="loadParticipantsBtn"
                class="primary-btn">
                View Participants
            </button>
        `;

        $('loadParticipantsBtn').addEventListener('click', async () => {
            const eventId = $('facultyEventSelect').value;

            if (!eventId) {
                toast('Please select an event.');
                return;
            }

            await loadParticipants(eventId);
        });

    } catch (error) {
        $('participantsList').textContent = error.message;
    }
}

// =============================================
// FACULTY - PARTICIPANTS AND ATTENDANCE
// =============================================

async function loadParticipants(eventId) {
    try {
        const result = await api(
            `/organizer/events/${eventId}/participants`
        );

        const participants = result.participants || [];

        $('participantsList').innerHTML = `
            <h3>Registered Participants</h3>

            ${
                participants.length
                ? participants.map(person => `
                    <div class="registration-row">

                        <div>
                            <strong>${esc(person.name)}</strong>

                            <small>
                                ${esc(person.email)}
                                · ${esc(person.department || '')}
                                · ${esc(person.status)}
                            </small>
                        </div>

                    </div>
                `).join('')
                : '<p>No participants yet.</p>'
            }
        `;

        $('attendanceList').innerHTML = `
            <h3>Attendance</h3>

            ${
                participants.length
                ? participants.map(person => `
                    <div class="registration-row">

                        <div>
                            <strong>${esc(person.name)}</strong>
                            <small>${esc(person.status)}</small>
                        </div>

                        <button
                            type="button"
                            class="primary-btn mark-attendance"
                            data-id="${person.registration_id}"
                            ${person.status === 'attended' ? 'disabled' : ''}
                        >
                            ${person.status === 'attended'
                                ? 'Marked Present'
                                : 'Mark Present'}
                        </button>

                    </div>
                `).join('')
                : '<p>No participants available.</p>'
            }
        `;

        $('attendanceList')
            .querySelectorAll('.mark-attendance')
            .forEach(button => {
                button.addEventListener('click', async () => {
                    try {
                        const result = await api(
                            `/organizer/attendance/${button.dataset.id}`,
                            {
                                method: 'PUT',
                                body: JSON.stringify({
                                    status: 'attended'
                                })
                            }
                        );

                        toast(result.message || 'Attendance updated.');

                        await loadParticipants(eventId);

                    } catch (error) {
                        toast(error.message);
                    }
                });
            });

    } catch (error) {
        $('participantsList').textContent = error.message;
        $('attendanceList').textContent = error.message;
    }
}

// =============================================
// FACULTY - REPORTS
// =============================================

async function loadFacultyReports() {
    if (!user || user.role !== 'organizer') return;

    const container = $('facultyReportsContent');

    try {
        const result = await api('/organizer/reports');

        const reports = result.reports || [];

        if (!reports.length) {
            container.innerHTML = '<p>No reports available.</p>';
            return;
        }

        container.innerHTML = reports.map(report => `
            <div class="registration-row">

                <div>
                    <strong>${esc(report.title)}</strong>

                    <small>
                        Status: ${esc(report.status)}
                        · Registrations: ${Number(report.registrations || 0)}
                        · Attendance: ${Number(report.attendance || 0)}
                        · Revenue: ₹${Number(report.revenue || 0).toFixed(2)}
                        · Rating: ${report.average_rating ?? 'N/A'}
                    </small>
                </div>

            </div>
        `).join('');

    } catch (error) {
        container.textContent = error.message;
    }
}

// =============================================
// ADMIN - PENDING EVENT APPROVALS
// =============================================

async function loadApprovals() {
    if (!user || user.role !== 'admin') return;

    const container = $('approvalList');

    try {
        const result = await api('/admin/events/pending');
        const events = result.events || [];

        if (!events.length) {
            container.innerHTML = '<p>No pending events.</p>';
            return;
        }

        container.innerHTML = events.map(event => `
            <div class="registration-row">

                <div>
                    <strong>${esc(event.title)}</strong>

                    <small>
                        ${formatDate(event.event_date)}
                        · ${esc(event.venue)}
                        · Faculty: ${esc(event.organizer_name || '')}
                    </small>
                </div>

                <button
                    type="button"
                    class="primary-btn approve-event"
                    data-id="${event.event_id}">
                    Approve
                </button>

                <button
                    type="button"
                    class="outline-btn reject-event"
                    data-id="${event.event_id}">
                    Reject
                </button>

            </div>
        `).join('');

        container.querySelectorAll('.approve-event, .reject-event')
            .forEach(button => {
                button.addEventListener('click', async () => {
                    const status = button.classList.contains('approve-event')
                        ? 'approved'
                        : 'rejected';

                    try {
                        const result = await api(
                            `/admin/events/${button.dataset.id}/status`,
                            {
                                method: 'PUT',
                                body: JSON.stringify({ status })
                            }
                        );

                        toast(result.message || `Event ${status}.`);

                        await loadApprovals();

                    } catch (error) {
                        toast(error.message);
                    }
                });
            });

    } catch (error) {
        container.textContent = error.message;
    }
}

// =============================================
// ADMIN - MANAGE USERS
// =============================================

async function loadUsers() {
    if (!user || user.role !== 'admin') return;

    const container = $('usersList');

    try {
        const result = await api('/admin/users');
        const users = result.users || [];

        if (!users.length) {
            container.innerHTML = '<p>No users found.</p>';
            return;
        }

        container.innerHTML = users.map(person => `
            <div class="registration-row">

                <div>
                    <strong>${esc(person.name)}</strong>

                    <small>
                        ${esc(person.email)}
                        · ${esc(person.role)}
                        · ${esc(person.department || '')}
                    </small>
                </div>

                <button
                    type="button"
                    class="outline-btn delete-user"
                    data-id="${person.id}"
                    data-type="${person.role}">
                    Delete
                </button>

            </div>
        `).join('');

        container.querySelectorAll('.delete-user')
            .forEach(button => {
                button.addEventListener('click', async () => {
                    if (!confirm(
                        'Delete this account? Related records may also be affected.'
                    )) return;

                    try {
                        const result = await api(
                            `/admin/users/${button.dataset.type}/${button.dataset.id}`,
                            { method: 'DELETE' }
                        );

                        toast(result.message || 'User deleted.');

                        await loadUsers();

                    } catch (error) {
                        toast(error.message);
                    }
                });
            });

    } catch (error) {
        container.textContent = error.message;
    }
}

// =============================================
// ADMIN - MANAGE VENUES
// =============================================

async function loadVenues() {
    if (!user || user.role !== 'admin') return;

    const container = $('venuesList');

    try {
        const result = await api('/admin/venues');
        const venues = result.venues || [];

        if (!venues.length) {
            container.innerHTML = '<p>No venues added yet.</p>';
            return;
        }

        container.innerHTML = venues.map(venue => `
            <div class="registration-row">

                <div>
                    <strong>${esc(venue.venue_name)}</strong>

                    <small>
                        ${esc(venue.location || '')}
                        · Capacity: ${Number(venue.capacity || 0)}
                        · ${venue.is_active ? 'Active' : 'Inactive'}
                    </small>
                </div>

                <button
                    type="button"
                    class="outline-btn delete-venue"
                    data-id="${venue.venue_id}">
                    Delete
                </button>

            </div>
        `).join('');

        container.querySelectorAll('.delete-venue')
            .forEach(button => {
                button.addEventListener('click', async () => {
                    if (!confirm('Delete this venue?')) return;

                    try {
                        const result = await api(
                            `/admin/venues/${button.dataset.id}`,
                            { method: 'DELETE' }
                        );

                        toast(result.message || 'Venue deleted.');

                        await loadVenues();

                    } catch (error) {
                        toast(error.message);
                    }
                });
            });

    } catch (error) {
        container.textContent = error.message;
    }
}

// =============================================
// ADMIN - ADD VENUE
// =============================================

$('venueForm').addEventListener('submit', async event => {
    event.preventDefault();

    const payload = {
        venue_name: $('venueName').value.trim(),
        location: $('venueLocation').value.trim(),
        capacity: Number($('venueCapacity').value),
        map_url: $('venueMapUrl').value.trim()
    };

    try {
        const result = await api('/admin/venues', {
            method: 'POST',
            body: JSON.stringify(payload)
        });

        $('venueMessage').textContent =
            result.message || 'Venue added successfully.';

        $('venueForm').reset();

        await loadVenues();

    } catch (error) {
        $('venueMessage').textContent = error.message;
    }
});

// =============================================
// ADMIN - OVERALL REPORTS
// =============================================

async function loadAdminReports() {
    if (!user || user.role !== 'admin') return;

    const container = $('adminReportsContent');

    try {
        const result = await api('/admin/reports');
        const reports = result.reports || {};

        const eventStats = reports.events || {};

        container.innerHTML = `
            <div class="form-card">

                <h3>CampusConnect Overview</h3>

                <p>
                    Total Students:
                    <strong>${Number(reports.students || 0)}</strong>
                </p>

                <p>
                    Total Faculty:
                    <strong>${Number(reports.faculty || 0)}</strong>
                </p>

                <p>
                    Total Events:
                    <strong>${Number(eventStats.total || 0)}</strong>
                </p>

                <p>
                    Approved Events:
                    <strong>${Number(eventStats.approved || 0)}</strong>
                </p>

                <p>
                    Pending Events:
                    <strong>${Number(eventStats.pending || 0)}</strong>
                </p>

                <p>
                    Rejected Events:
                    <strong>${Number(eventStats.rejected || 0)}</strong>
                </p>

                <p>
                    Registrations:
                    <strong>${Number(reports.registrations || 0)}</strong>
                </p>

                <p>
                    Attendance:
                    <strong>${Number(reports.attendance || 0)}</strong>
                </p>

                <p>
                    Revenue:
                    <strong>₹${Number(reports.revenue || 0).toFixed(2)}</strong>
                </p>

            </div>
        `;

    } catch (error) {
        container.textContent = error.message;
    }
}

// =============================================
// SEARCH AND FILTER EVENTS
// =============================================

$('searchBtn').addEventListener('click', loadEvents);

$('searchInput').addEventListener('keydown', event => {
    if (event.key === 'Enter') {
        loadEvents();
    }
});

$('categoryFilter').addEventListener('change', loadEvents);
$('dateFilter').addEventListener('change', loadEvents);

// =============================================
// INITIALIZE APPLICATION
// =============================================

updateUser();
switchAuth('login');

if (token && user) {
    showDashboard();

    loadDashboard().catch(error => {
        console.error('Dashboard loading error:', error);
        toast(error.message);
    });
} else {
    token = '';
    user = null;

    localStorage.removeItem('cems_token');
    localStorage.removeItem('cems_user');

    showLoginPage();
}
