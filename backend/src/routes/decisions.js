const express = require('express');
const { v4: uuidv4 } = require('uuid');
const jwt = require('jsonwebtoken');
const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET || 'decision-notes-secret-2024';

// 认证中间件
router.use(async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '未登录' });
  }
  try {
    req.user = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
    next();
  } catch (err) {
    return res.status(401).json({ error: '登录已过期' });
  }
});

// 获取决策列表
router.get('/', async (req, res) => {
  try {
    const uid = req.user.id;
    const list = await req.db.all(
      `SELECT DISTINCT d.*, u.username as creator_name 
       FROM decisions d JOIN users u ON d.creator_id = u.id 
       LEFT JOIN collaborators c ON d.id = c.decision_id 
       WHERE d.creator_id = $1 OR c.user_id = $1 
       ORDER BY d.updated_at DESC`,
      [uid]
    );
    for (const d of list) {
      d.improvements = await req.db.all('SELECT * FROM improvements WHERE decision_id = $1 ORDER BY sort_order', [d.id]);
      const vc = await req.db.get('SELECT COUNT(*) as c FROM decision_versions WHERE decision_id = $1', [d.id]);
      d.versionCount = parseInt(vc.c);
    }
    res.json({ decisions: list });
  } catch (e) {
    res.status(500).json({ error: '服务器错误' });
  }
});

// 获取单个决策
router.get('/:id', async (req, res) => {
  try {
    const d = await req.db.get(
      'SELECT d.*, u.username as creator_name FROM decisions d JOIN users u ON d.creator_id = u.id WHERE d.id = $1',
      [req.params.id]
    );
    if (!d) return res.status(404).json({ error: '决策不存在' });
    d.improvements = await req.db.all('SELECT * FROM improvements WHERE decision_id = $1 ORDER BY sort_order', [req.params.id]);
    d.versions = await req.db.all(
      `SELECT v.*, u.username as author_name FROM decision_versions v JOIN users u ON v.author_id = u.id WHERE v.decision_id = $1 ORDER BY v.created_at DESC`,
      [req.params.id]
    );
    res.json({ decision: d });
  } catch (e) {
    res.status(500).json({ error: '服务器错误' });
  }
});

// 创建决策
router.post('/', async (req, res) => {
  try {
    const uid = req.user.id;
    const { title, decision, reason, expectedEffect, improvements } = req.body;
    if (!title || !decision) return res.status(400).json({ error: '标题和决策内容不能为空' });
    const id = uuidv4();
    const now = new Date().toISOString();
    await req.db.run(
      'INSERT INTO decisions (id, title, decision, reason, expected_effect, creator_id, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [id, title, decision, reason || '', expectedEffect || '', uid, now, now]
    );
    if (improvements && Array.isArray(improvements)) {
      for (let i = 0; i < improvements.length; i++) {
        await req.db.run('INSERT INTO improvements (id, decision_id, content, sort_order) VALUES ($1,$2,$3,$4)',
          [uuidv4(), id, improvements[i], i]);
      }
    }
    await req.db.run(
      'INSERT INTO decision_versions (id, decision_id, snapshot, message, author_id, parent_version_id) VALUES ($1,$2,$3,$4,$5,NULL)',
      [uuidv4(), id, JSON.stringify({ title, decision, reason, expectedEffect, improvements }), '创建决策', uid]
    );
    const nd = await req.db.get('SELECT * FROM decisions WHERE id = $1', [id]);
    nd.improvements = await req.db.all('SELECT * FROM improvements WHERE decision_id = $1 ORDER BY sort_order', [id]);
    res.json({ message: '创建成功', decision: nd });
  } catch (e) {
    res.status(500).json({ error: '服务器错误' });
  }
});

// 更新决策
router.put('/:id', async (req, res) => {
  try {
    const uid = req.user.id;
    const { id } = req.params;
    const { title, decision, reason, expectedEffect, improvements, message } = req.body;
    const ex = await req.db.get('SELECT * FROM decisions WHERE id = $1', [id]);
    if (!ex) return res.status(404).json({ error: '决策不存在' });
    const now = new Date().toISOString();
    await req.db.run(
      'UPDATE decisions SET title=$1, decision=$2, reason=$3, expected_effect=$4, updated_at=$5 WHERE id=$6',
      [title || ex.title, decision || ex.decision, reason !== undefined ? reason : ex.reason,
       expectedEffect !== undefined ? expectedEffect : ex.expected_effect, now, id]
    );
    if (improvements && Array.isArray(improvements)) {
      await req.db.run('DELETE FROM improvements WHERE decision_id = $1', [id]);
      for (let i = 0; i < improvements.length; i++) {
        await req.db.run('INSERT INTO improvements (id, decision_id, content, sort_order) VALUES ($1,$2,$3,$4)',
          [uuidv4(), id, typeof improvements[i] === 'string' ? improvements[i] : improvements[i].content, i]);
      }
    }
    const ud = await req.db.get('SELECT * FROM decisions WHERE id = $1', [id]);
    ud.improvements = await req.db.all('SELECT * FROM improvements WHERE decision_id = $1 ORDER BY sort_order', [id]);
    const lv = await req.db.get('SELECT id FROM decision_versions WHERE decision_id = $1 ORDER BY created_at DESC LIMIT 1', [id]);
    await req.db.run(
      'INSERT INTO decision_versions (id, decision_id, snapshot, message, author_id, parent_version_id) VALUES ($1,$2,$3,$4,$5,$6)',
      [uuidv4(), id, JSON.stringify({ title: ud.title, decision: ud.decision, reason: ud.reason, expected_effect: ud.expected_effect, improvements: ud.improvements }),
       message || '更新决策', uid, lv ? lv.id : null]
    );
    res.json({ message: '更新成功', decision: ud });
  } catch (e) {
    res.status(500).json({ error: '服务器错误' });
  }
});

// 删除决策
router.delete('/:id', async (req, res) => {
  try {
    const d = await req.db.get('SELECT * FROM decisions WHERE id = $1', [req.params.id]);
    if (!d) return res.status(404).json({ error: '决策不存在' });
    if (d.creator_id !== req.user.id) return res.status(403).json({ error: '只有创建者才能删除' });
    await req.db.run('DELETE FROM decisions WHERE id = $1', [req.params.id]);
    res.json({ message: '已删除' });
  } catch (e) {
    res.status(500).json({ error: '服务器错误' });
  }
});

// 获取版本列表
router.get('/:id/versions', async (req, res) => {
  try {
    const versions = await req.db.all(
      `SELECT v.id, v.message, v.author_id, u.username as author_name, v.created_at, v.parent_version_id 
       FROM decision_versions v JOIN users u ON v.author_id = u.id 
       WHERE v.decision_id = $1 ORDER BY v.created_at DESC`,
      [req.params.id]
    );
    res.json({ versions });
  } catch (e) {
    res.status(500).json({ error: '服务器错误' });
  }
});

// 获取单个版本
router.get('/:id/versions/:vid', async (req, res) => {
  try {
    const v = await req.db.get(
      `SELECT v.*, u.username as author_name FROM decision_versions v JOIN users u ON v.author_id = u.id WHERE v.id = $1 AND v.decision_id = $2`,
      [req.params.vid, req.params.id]
    );
    if (!v) return res.status(404).json({ error: '版本不存在' });
    v.snapshot = JSON.parse(v.snapshot);
    res.json({ version: v });
  } catch (e) {
    res.status(500).json({ error: '服务器错误' });
  }
});

// 回滚到指定版本
router.post('/:id/rollback/:vid', async (req, res) => {
  try {
    const uid = req.user.id;
    const v = await req.db.get('SELECT * FROM decision_versions WHERE id = $1 AND decision_id = $2', [req.params.vid, req.params.id]);
    if (!v) return res.status(404).json({ error: '版本不存在' });
    const s = JSON.parse(v.snapshot);
    const now = new Date().toISOString();
    await req.db.run(
      'UPDATE decisions SET title=$1, decision=$2, reason=$3, expected_effect=$4, updated_at=$5 WHERE id=$6',
      [s.title, s.decision, s.reason || '', s.expected_effect || '', now, req.params.id]
    );
    await req.db.run('DELETE FROM improvements WHERE decision_id = $1', [req.params.id]);
    if (s.improvements && Array.isArray(s.improvements)) {
      for (let i = 0; i < s.improvements.length; i++) {
        await req.db.run('INSERT INTO improvements (id, decision_id, content, sort_order) VALUES ($1,$2,$3,$4)',
          [uuidv4(), req.params.id, typeof s.improvements[i] === 'string' ? s.improvements[i] : s.improvements[i].content, i]);
      }
    }
    await req.db.run(
      'INSERT INTO decision_versions (id, decision_id, snapshot, message, author_id, parent_version_id) VALUES ($1,$2,$3,$4,$5,$6)',
      [uuidv4(), req.params.id, v.snapshot, '回滚到版本 ' + req.params.vid.substring(0, 8), uid, req.params.vid]
    );
    const ud = await req.db.get('SELECT * FROM decisions WHERE id = $1', [req.params.id]);
    ud.improvements = await req.db.all('SELECT * FROM improvements WHERE decision_id = $1 ORDER BY sort_order', [req.params.id]);
    res.json({ message: '回滚成功', decision: ud });
  } catch (e) {
    res.status(500).json({ error: '服务器错误' });
  }
});

module.exports = router;
