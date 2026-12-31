const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const compilerRoot = '/Applications/wechatwebdevtools.app/Contents/Resources/package.nw/node_modules/wcc-exec';
const pages = ['menu/menu', 'profile/profile', 'member-benefit/member-benefit', 'mvp-mall/mvp-mall', 'orders/orders'];
for (const [compiler, extension] of [['wcc', 'wxml'], ['wcsc', 'wxss']]) {
  const binary = path.join(compilerRoot, compiler);
  test(`微信开发者工具实际${extension}编译：分类兑换、会员、抽奖与MVP商城`, { skip: !fs.existsSync(binary) }, () => {
    const result = spawnSync(binary, pages.map(page => `pages/${page}.${extension}`), { cwd: root, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.ok(result.stdout.length > 0);
  });
}
