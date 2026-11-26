import { v2 as cloudinary } from 'cloudinary';
import { fileTypeFromBuffer } from 'file-type';

const supportedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
let configured = false;

const cloudinaryEnvironmentNames = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'];

export function getCloudinaryConfiguration() {
  const missing = cloudinaryEnvironmentNames.filter((name) => !process.env[name]?.trim());
  return {
    configured: missing.length === 0,
    missing,
    error: missing.length ? `Photo uploads need ${missing.join(', ')} in the server environment.` : '',
  };
}

function configureCloudinary() {
  const status = getCloudinaryConfiguration();
  if (!status.configured) {
    const error = new Error(status.error);
    error.status = 503;
    throw error;
  }
  if (!configured) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME.trim(),
      api_key: process.env.CLOUDINARY_API_KEY.trim(),
      api_secret: process.env.CLOUDINARY_API_SECRET.trim(),
      secure: true,
    });
    configured = true;
  }
}

export async function validateImageBuffer(buffer) {
  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || !supportedMimeTypes.has(detected.mime)) {
    const error = new Error('Choose a JPEG, PNG, or WebP image.');
    error.status = 415;
    throw error;
  }
  return detected;
}

export async function uploadGuestPhoto(buffer, detectedMime) {
  configureCloudinary();
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      folder: 'everafter-guestbook',
      resource_type: 'image',
      allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
      format: detectedMime === 'image/jpeg' ? 'jpg' : detectedMime.split('/')[1],
      transformation: [{ width: 1600, height: 1600, crop: 'limit', quality: 'auto:good' }],
    }, (error, result) => {
      if (error || !result) {
        const uploadError = new Error('Cloudinary could not complete the photo upload. Check its configuration and service status.');
        uploadError.status = 503;
        return reject(uploadError);
      }
      resolve({ url: result.secure_url, publicId: result.public_id });
    });
    stream.end(buffer);
  });
}

export async function deleteGuestPhoto(publicId) {
  if (!publicId) return;
  configureCloudinary();
  await cloudinary.uploader.destroy(publicId, { resource_type: 'image', invalidate: true });
}
