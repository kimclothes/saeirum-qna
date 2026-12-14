'use strict';

/**
 * Server-Sent Events 허브.
 * 연결된 모든 화면(발표자·참여자·통계)에 같은 이벤트를 동시에 밀어 줍니다.
 */

const clients = new Set();

function write(res, payload) {
  try {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  } catch (err) {
    clients.delete(res);
  }
}

function handler(req, res) {
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no' // nginx/Render 프록시가 버퍼링하지 않도록
  });
  res.flushHeaders?.();

  // 브라우저가 끊기면 3초 뒤 자동 재연결
  res.write('retry: 3000\n\n');
  clients.add(res);
  write(res, { type: 'hello', clients: clients.size, at: Date.now() });

  // 프록시가 유휴 연결을 끊지 않도록 25초마다 주석 하트비트
  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch (err) {
      clearInterval(ping);
      clients.delete(res);
    }
  }, 25000);

  const close = () => {
    clearInterval(ping);
    clients.delete(res);
  };

  req.on('close', close);
  req.on('aborted', close);
  res.on('error', close);
}

function broadcast(payload) {
  for (const res of [...clients]) write(res, payload);
}

function count() {
  return clients.size;
}

module.exports = { handler, broadcast, count };
