#!/usr/bin/env node
/**
 * Ensures Android `expo-camera` keeps `imageCaptureUseCase.targetRotation` locked to
 * the live preview display rotation (Surface.ROTATION_0 in portrait-locked apps) instead
 * of letting raw accelerometer tilt flip flat-table document scans 90° sideways.
 *
 * Idempotent: safe to run repeatedly via `npm postinstall` or before Gradle builds.
 */
const fs = require('fs');
const path = require('path');

const targetFile = path.join(
  __dirname,
  '..',
  'node_modules',
  'expo-camera',
  'android',
  'src',
  'main',
  'java',
  'expo',
  'modules',
  'camera',
  'ExpoCameraView.kt'
);

if (!fs.existsSync(targetFile)) {
  console.log('[patch-expo-camera-portrait] ExpoCameraView.kt not found; skipping.');
  process.exit(0);
}

let src = fs.readFileSync(targetFile, 'utf8');
const MARKER = '// [wander-ledger] lock capture targetRotation to live preview display';

if (src.includes(MARKER)) {
  console.log('[patch-expo-camera-portrait] Already applied.');
  process.exit(0);
}

// 1. Keep imageCaptureUseCase aligned with previewView.display?.rotation in orientation listener
const listenerOriginal =
  '        imageAnalysisUseCase?.targetRotation = rotation\n' +
  '        imageCaptureUseCase?.targetRotation = rotation';

const listenerPatched =
  `        ${MARKER}\n` +
  '        imageAnalysisUseCase?.targetRotation = rotation\n' +
  '        imageCaptureUseCase?.targetRotation = previewView.display?.rotation ?: Surface.ROTATION_0';

if (!src.includes(listenerOriginal)) {
  console.error('[patch-expo-camera-portrait] Could not locate orientationEventListener block.');
  process.exit(1);
}
src = src.replace(listenerOriginal, listenerPatched);

// 2. Enforce live preview display rotation right before takePicture()
const takePicOriginal = '    imageCaptureUseCase?.takePicture(';
const takePicPatched =
  '    imageCaptureUseCase?.targetRotation = previewView.display?.rotation ?: Surface.ROTATION_0\n' +
  '    imageCaptureUseCase?.takePicture(';

if (!src.includes(takePicOriginal)) {
  console.error('[patch-expo-camera-portrait] Could not locate takePicture() call.');
  process.exit(1);
}
src = src.replace(takePicOriginal, takePicPatched);

// 3. Initialize ImageCapture.Builder with preview display rotation
const builderOriginal =
  '    val imageCaptureBuilder = ImageCapture.Builder()\n' +
  '      .setResolutionSelector(resolutionSelector)';
const builderPatched =
  '    val imageCaptureBuilder = ImageCapture.Builder()\n' +
  '      .setTargetRotation(previewView.display?.rotation ?: Surface.ROTATION_0)\n' +
  '      .setResolutionSelector(resolutionSelector)';

if (!src.includes(builderOriginal)) {
  console.error('[patch-expo-camera-portrait] Could not locate ImageCapture.Builder() block.');
  process.exit(1);
}
src = src.replace(builderOriginal, builderPatched);

fs.writeFileSync(targetFile, src, 'utf8');
console.log('[patch-expo-camera-portrait] Successfully patched ExpoCameraView.kt.');
