
require('dotenv').config();

const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

async function createAdmin() {
    const db = await mysql.createConnection({
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'campus_events'
    });

    const name = 'Campus Admin';
    const email = 'admin@campusconnect.com';
    const password = 'Admin@123';

    const hash = await bcrypt.hash(password, 10);

    try {
        await db.execute(
            `INSERT INTO admins (name,email,password_hash)
             VALUES (?,?,?)`,
            [name, email, hash]
        );

        console.log('Admin account created successfully!');
        console.log('Email:', email);
        console.log('Password:', password);

    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            console.log('This admin account already exists.');
        } else {
            console.error(error);
        }
    } finally {
        await db.end();
    }
}

createAdmin();
