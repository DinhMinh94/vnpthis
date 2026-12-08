const { execFile } = require('child_process');
const path = require('path');

const REPO_ROOT = path.join(__dirname, '../..');

function runGit(args, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: REPO_ROOT, timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) {
        return reject(new Error(stderr?.trim() || err.message));
      }
      resolve(String(stdout || '').trim());
    });
  });
}

/**
 * Kiểm tra xem nhánh hiện tại có commit mới hơn trên origin/main không
 */
async function checkGitUpdates() {
  try {
    const currentHash = await runGit(['rev-parse', '--short', 'HEAD'], 5000).catch(() => 'unknown');
    await runGit(['fetch', 'origin', '--quiet'], 8000);
    const behindRaw = await runGit(['rev-list', '--count', 'HEAD..origin/main'], 5000).catch(() => '0');
    const behindCount = parseInt(behindRaw, 10) || 0;
    let commits = [];
    if (behindCount > 0) {
      const logOut = await runGit(['log', 'HEAD..origin/main', '--oneline', '-n', '5'], 5000).catch(() => '');
      commits = logOut ? logOut.split(/\r?\n/).filter(Boolean) : [];
    }
    return {
      success: true,
      currentHash,
      behindCount,
      hasUpdate: behindCount > 0,
      commits,
      checkedAt: new Date().toISOString()
    };
  } catch (err) {
    return {
      success: false,
      hasUpdate: false,
      behindCount: 0,
      commits: [],
      error: err.message,
      checkedAt: new Date().toISOString()
    };
  }
}

/**
 * Kéo code mới nhất từ origin/main
 */
async function pullGitUpdates() {
  const output = await runGit(['pull', '--rebase', '--autostash', 'origin', 'main'], 15000);
  const currentHash = await runGit(['rev-parse', '--short', 'HEAD'], 5000).catch(() => 'unknown');
  return {
    success: true,
    currentHash,
    message: 'Đã cập nhật code mới nhất từ origin/main',
    output
  };
}

module.exports = {
  checkGitUpdates,
  pullGitUpdates
};
