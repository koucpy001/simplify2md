// v0.4.0 P1-03 pure image viewer helpers.
import assert from 'node:assert/strict'
import {
  imageRotationTransform,
  imageSaveName,
  isLocalImageSrc,
  nextGalleryIndex,
  rotateClockwise,
  rotateCounterClockwise,
  rotatedViewerSize,
} from './src/lib/image-viewer'

// Gallery navigation clamps at first/last (no wrap) and tolerates empty lists.
assert.equal(nextGalleryIndex(0, 3, 1), 1)
assert.equal(nextGalleryIndex(2, 3, 1), 2)
assert.equal(nextGalleryIndex(0, 3, -1), 0)
assert.equal(nextGalleryIndex(1, 3, -1), 0)
assert.equal(nextGalleryIndex(0, 0, 1), 0)
assert.equal(nextGalleryIndex(99, 4, 0), 3)

assert.equal(rotateClockwise(0), 90)
assert.equal(rotateClockwise(270), 0)
assert.equal(rotateCounterClockwise(0), 270)
assert.equal(rotateCounterClockwise(90), 0)
assert.equal(rotateCounterClockwise(180), 90)

const base = { width: 400, height: 300 }
assert.deepEqual(rotatedViewerSize(base, 0), { width: 400, height: 300 })
assert.deepEqual(rotatedViewerSize(base, 90), { width: 300, height: 400 })
assert.deepEqual(rotatedViewerSize(base, 180), { width: 400, height: 300 })
assert.deepEqual(rotatedViewerSize(base, 270), { width: 300, height: 400 })
assert.equal(
  imageRotationTransform({ zoom: 2, x: 10, y: -20 }, 90),
  'translate(10px, -20px) rotate(90deg) scale(2)',
)

assert.equal(imageSaveName('images/figure-1.jpg', 0), 'figure-1.jpg')
assert.equal(imageSaveName('images/%E5%9B%BE%20%E4%B8%80.png', 0), '图 一.png')
assert.equal(imageSaveName('https://example.com/dir/photo.webp?x=1#y', 0), 'photo.webp')
assert.equal(imageSaveName('', 2), 'image-3.png')
assert.equal(imageSaveName('weird:name*.png', 0), 'weird_name_.png')
assert.equal(imageSaveName('..', 1), 'image-2.png')

assert.equal(isLocalImageSrc('images/a.png'), true)
assert.equal(isLocalImageSrc('D:/docs/a.png'), true)
assert.equal(isLocalImageSrc('https://example.com/a.png'), false)
assert.equal(isLocalImageSrc('data:image/png;base64,AAAA'), false)
assert.equal(isLocalImageSrc('blob:https://x/y'), false)
assert.equal(isLocalImageSrc(''), false)
console.log('image viewer policies OK')
