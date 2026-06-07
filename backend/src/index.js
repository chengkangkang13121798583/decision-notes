const express = require('express');
const cors = require('cors');
const path = require('path');
const { Pool } = require('pg');

const authRoutes = require('./routes/auth');
const decisionRoutes = require('./routes/decisions');

const app = express();
const PORT = process.env.PORT || 3000;

// PostgreSQL 连接（Railway 会自动提供 DATABASE_URL）
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://localhost:5432/decision_notes',
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

// 数据库初始化
async function initDb() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS decisions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        decision TEXT NOT NULL,
        reason TEXT DEFAULT '',
        expected_effect TEXT DEFAULT '',
        status TEXT DEFAULT '进行中',
        creator_id TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS improvements (
        id TEXT PRIMARY KEY,
        decision_id TEXT NOT NULL,
        content TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0,
        completed INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS decision_versions (
        id TEXT PRIMARY KEY,
        decision_id TEXT NOT NULL,
        snapshot TEXT NOT NULL,
        message TEXT DEFAULT '',
        author_id TEXT NOT NULL,
        parent_version_id TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS collaborators (
        decision_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT DEFAULT 'editor',
        PRIMARY KEY (decision_id, user_id)
      )
    `);
    console.log('✅ 数据库初始化完成');
  } finally {
    client.release();
  }
}

// 数据库工具函数
const db = {
  async query(text, params) {
    const result = await pool.query(text, params);
    return result;
  },
  async get(text, params) {
    const result = await pool.query(text, params);
    return result.rows[0] || null;
  },
  async all(text, params) {
    const result = await pool.query(text, params);
    return result.rows;
  },
  async run(text, params) {
    const result = await pool.query(text, params);
    return { changes: result.rowCount };
  }
};

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, '..', '..', 'frontend')));

// 注入 db 到请求
app.use((req, res, next) => {
  req.db = db;
  next();
});

app.use('/api/auth', authRoutes);
app.use('/api/decisions', decisionRoutes);
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.use((req, res) => res.sendFile(path.join(__dirname, '..', '..', 'frontend', 'index.html')));

async function start() {
  await initDb();
  app.listen(PORT, '0.0.0.0', () => {
    console.log('✅ 决策笔记启动成功');
    console.log('📡 地址: http://localhost:' + PORT);
  });
}
start().catch(e => { console.error('❌ 启动失败:', e); process.exit(1); });
