const express = require('express');
const { v4: uuidv4 } = require('uuid');
const jwt = require('jsonwebtoken');
const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET || 'decision-notes-secret-2024';

// 生成加减法题目
router.get('/math-question', (req, res) => {
  const a = Math.floor(Math.random() * 90) + 10;
  const b = Math.floor(Math.random() * 90) + 10;
  const op = Math.random() > 0.5 ? '+' : '-';
  let answer, question;
  if (op === '+') {
    answer = a + b;
    question = `${a} + ${b} = ?`;
  } else {
    if (a >= b) {
      answer = a - b;
      question = `${a} - ${b} = ?`;
    } else {
      answer = b - a;
      question = `${b} - ${a} = ?`;
    }
  }
  res.json({ question, answer });
});

// 登录（自动注册）
router.post('/login', async (req, res) => {
  try {
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: '请输入用户名' });
    if (username.length > 20) return res.status(400).json({ error: '用户名太长' });

    let user = await req.db.get('SELECT * FROM users WHERE username = $1', [username]);
    if (!user) {
      const id = uuidv4();
      await req.db.run('INSERT INTO users (id, username) VALUES ($1, $2)', [id, username]);
      user = { id, username };
    }

    const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ message: '登录成功', user: { id: user.id, username: user.username }, token });
  } catch (e) {
    res.status(500).json({ error: '服务器错误' });
  }
});

module.exports = router;
