import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SPLASH_DARK_BG,
  SPLASH_LIGHT_BG,
  getSplashThemePalette,
  resolveSplashIsDark
} from '../src/lib/splashTheme.js';

test('resolveSplashIsDark respects explicit app theme and system preference', () => {
  assert.equal(resolveSplashIsDark({ appTheme: 'dark', prefersDark: false }), true);
  assert.equal(resolveSplashIsDark({ appTheme: 'light', prefersDark: true }), false);
  assert.equal(resolveSplashIsDark({ appTheme: 'system', prefersDark: true }), true);
  assert.equal(resolveSplashIsDark({ appTheme: 'system', prefersDark: false }), false);
  assert.equal(resolveSplashIsDark({ resolvedTheme: 'dark' }), true);
  assert.equal(resolveSplashIsDark({ resolvedTheme: 'light' }), false);
  assert.equal(resolveSplashIsDark({ domIsDark: true }), true);
  assert.equal(resolveSplashIsDark({}), false);
});

test('getSplashThemePalette returns exact dark and light default backgrounds', () => {
  const darkPalette = getSplashThemePalette(true);
  const lightPalette = getSplashThemePalette(false);

  assert.equal(SPLASH_DARK_BG, '#090d16');
  assert.equal(SPLASH_LIGHT_BG, '#f8fafc');
  assert.equal(darkPalette.background, '#090d16');
  assert.equal(darkPalette.mode, 'dark');
  assert.equal(lightPalette.background, '#f8fafc');
  assert.equal(lightPalette.mode, 'light');
});

test('boy-studying.json Lottie asset exists with 1400x980 aspect ratio', () => {
  const assetPath = path.resolve(process.cwd(), 'src/assets/lottie/boy-studying.json');
  const raw = fs.readFileSync(assetPath, 'utf8');
  const parsed = JSON.parse(raw);

  assert.equal(parsed.w, 1400);
  assert.equal(parsed.h, 980);
  assert.ok(Array.isArray(parsed.layers) && parsed.layers.length > 0);
});
