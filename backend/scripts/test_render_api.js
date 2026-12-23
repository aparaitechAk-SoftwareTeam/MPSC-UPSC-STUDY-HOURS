const https = require('https');

function postJson(url, payload) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const parsed = new URL(url);
    const req = https.request({
      hostname: parsed.hostname,
      port: 443,
      path: parsed.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data)
      }
    }, res => {
      let body = '';
      res.on('data', d => body += d);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function test() {
  console.log('Testing login on live Render deployment...');
  const res = await postJson('https://mpsc-upsc-study-hours.onrender.com/api/auth/login', {
    email: 'student@abhyas.local',
    password: 'Student123!'
  });
  console.log('Login Status:', res.status);
  console.log('Login Response:', res.body);
}

test().catch(console.error);
