const http = require('http');
const https = require('https');
const axios = require('axios');

let agentsConfigured = false;

/**
 * Kích hoạt HTTP/HTTPS Keep-Alive cho toàn bộ axios requests
 * Giúp tái sử dụng kết nối TCP/TLS tới cổng HMIS, giảm độ trễ handshake.
 */
function configureAxiosKeepAlive() {
  if (agentsConfigured) return;
  agentsConfigured = true;
  axios.defaults.httpAgent = new http.Agent({
    keepAlive: true,
    maxSockets: 64,
    maxFreeSockets: 16,
    timeout: 60000
  });
  axios.defaults.httpsAgent = new https.Agent({
    keepAlive: true,
    maxSockets: 64,
    maxFreeSockets: 16,
    timeout: 60000
  });
}

/**
 * Chạy mảng tác vụ bất đồng bộ song song với giới hạn concurrency,
 * vẫn bảo toàn đúng thứ tự phần tử trả về như mảng đầu vào.
 *
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
async function runWithConcurrency(items, concurrency = 6, worker) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const limit = Math.max(1, Math.min(Number(concurrency) || 6, items.length));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runner() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: limit }, () => runner());
  await Promise.all(workers);
  return results;
}

module.exports = {
  configureAxiosKeepAlive,
  runWithConcurrency
};
