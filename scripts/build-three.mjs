// Rebuilds public/js/vendor/three.min.js: only the parts of three.js this game uses.
// Run once after changing the list:  npm i --no-save three@0.187.0 esbuild && node scripts/build-three.mjs
import { build } from 'esbuild';
import { writeFileSync, readFileSync } from 'node:fs';

const names = `WebGLRenderer Scene PerspectiveCamera Color Fog HemisphereLight DirectionalLight AmbientLight
Group Object3D Mesh LineSegments Points Sprite InstancedMesh BufferGeometry BufferAttribute Float32BufferAttribute
PlaneGeometry CircleGeometry BoxGeometry SphereGeometry IcosahedronGeometry TorusGeometry CylinderGeometry
ConeGeometry ExtrudeGeometry Shape EdgesGeometry RingGeometry MeshLambertMaterial MeshBasicMaterial
LineBasicMaterial PointsMaterial SpriteMaterial CanvasTexture SRGBColorSpace RepeatWrapping ClampToEdgeWrapping
LinearFilter LinearMipmapLinearFilter Vector3 Vector2 Matrix4 Quaternion Euler MathUtils AdditiveBlending
NormalBlending DoubleSide FrontSide BackSide DynamicDrawUsage`.split(/\s+/);

const out = await build({
  stdin: { contents: `export { ${names.join(', ')} } from 'three';`, resolveDir: process.cwd() },
  bundle: true, format: 'esm', minify: true, legalComments: 'none', write: false,
});
const head = '/**\n * three.js r187 (subset bundled with esbuild for this game), https://threejs.org\n' +
  ' * Copyright 2010-2026 three.js authors. MIT License: https://github.com/mrdoob/three.js/blob/dev/LICENSE\n */\n';
writeFileSync('public/js/vendor/three.min.js', head + out.outputFiles[0].text);
console.log('wrote public/js/vendor/three.min.js', readFileSync('public/js/vendor/three.min.js').length, 'bytes');
