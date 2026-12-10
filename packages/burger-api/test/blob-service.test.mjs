import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BlobService } from '../dist/src/blob-service.js';

async function createFixture(t) {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'burger-api-images-'));
  t.after(async () => fs.rm(directory, { recursive: true }));
  t.mock.method(process, 'cwd', () => directory);
  const images = path.join(directory, 'data', 'images');
  await fs.mkdir(images, { recursive: true });

  const storageUrl = process.env.AZURE_STORAGE_URL;
  delete process.env.AZURE_STORAGE_URL;
  try {
    return { directory, images, blobs: await BlobService.getInstance() };
  } finally {
    if (storageUrl !== undefined) {
      process.env.AZURE_STORAGE_URL = storageUrl;
    }
  }
}

test('local fallback serves nested images and rejects paths outside its relative namespace', async (t) => {
  const { directory, images, blobs } = await createFixture(t);
  await fs.mkdir(path.join(images, 'burgers'));
  const file = path.join(images, 'burgers', 'photo.jpg');
  const contents = Buffer.from('sample image');
  await fs.writeFile(file, contents);

  assert.deepEqual(await blobs.getBlob('burgers/photo.jpg'), contents);
  assert.equal(await blobs.getBlob('missing.jpg'), undefined);

  const realpath = t.mock.method(fs, 'realpath');
  assert.equal(await blobs.getBlob(file), undefined);
  assert.equal(await blobs.getBlob(path.relative(images, directory)), undefined);
  assert.equal(realpath.mock.callCount(), 0);
});

test('local fallback only follows directory links that resolve inside the image root', async (t) => {
  const { directory, images, blobs } = await createFixture(t);
  const inside = path.join(images, 'burgers');
  const outside = path.join(directory, 'data', 'images-other');
  await fs.mkdir(inside);
  await fs.mkdir(outside);
  const contents = Buffer.from('sample image');
  await fs.writeFile(path.join(inside, 'photo.jpg'), contents);
  await fs.writeFile(path.join(outside, 'photo.jpg'), contents);
  await fs.symlink(inside, path.join(images, 'internal'), 'junction');
  await fs.symlink(outside, path.join(images, 'external'), 'junction');

  assert.deepEqual(await blobs.getBlob('internal/photo.jpg'), contents);
  assert.equal(await blobs.getBlob('external/photo.jpg'), undefined);
});
