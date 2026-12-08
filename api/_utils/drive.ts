import { google } from 'googleapis';
import stream from 'stream';
import prisma from '../_prisma';

interface CachedDriveConfig {
  clientEmail: string;
  privateKey: string;
  folderId: string;
  expiresAt: number;
}

let cachedConfig: CachedDriveConfig | null = null;
const DRIVE_CONFIG_TTL_MS = 5 * 60 * 1000;

let cachedClients: Record<string, { drive: any; expiresAt: number }> = {};
const mimeTypeCache = new Map<string, string>();

export function invalidateDriveCache() {
  cachedConfig = null;
  cachedClients = {};
}

function getOrCreateDriveInstance(clientEmail: string, privateKey: string, scopes: string[]) {
  const scopeKey = scopes.join(',');
  const existing = cachedClients[scopeKey];
  if (existing && existing.expiresAt > Date.now()) {
    return existing.drive;
  }

  const formattedPrivateKey = formatPrivateKey(privateKey);
  const auth = new google.auth.GoogleAuth({
    credentials: {
      client_email: clientEmail,
      private_key: formattedPrivateKey,
    },
    scopes,
  });

  const drive = google.drive({ version: 'v3', auth });
  cachedClients[scopeKey] = { drive, expiresAt: Date.now() + DRIVE_CONFIG_TTL_MS };
  return drive;
}

async function getDriveConfig(): Promise<{ clientEmail: string; privateKey: string; folderId: string }> {
  if (cachedConfig && cachedConfig.expiresAt > Date.now()) {
    return cachedConfig;
  }

  const settings = await prisma.setting.findMany({
    where: {
      key: {
        in: ['drive_client_email', 'drive_private_key', 'drive_folder_id']
      }
    }
  });

  const config = settings.reduce((acc: any, s) => {
    acc[s.key] = s.value;
    return acc;
  }, {});

  cachedConfig = {
    clientEmail: config.drive_client_email || '',
    privateKey: config.drive_private_key || '',
    folderId: config.drive_folder_id || '',
    expiresAt: Date.now() + DRIVE_CONFIG_TTL_MS
  };

  return cachedConfig;
}

function formatPrivateKey(key: string) {
  let formatted = key;
  try {
    if (formatted.trim().startsWith('{')) {
      const parsed = JSON.parse(formatted);
      if (parsed.private_key) {
        formatted = parsed.private_key;
      }
    }
  } catch(e) {}
  formatted = formatted.replace(/\\n/g, '\n');
  if (formatted.startsWith('"') && formatted.endsWith('"')) {
    formatted = formatted.slice(1, -1);
  }
  return formatted;
}

async function getOrCreateFolder(drive: any, parentId: string, folderName: string): Promise<string> {
  const query = `'${parentId}' in parents and name = '${folderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const res = await drive.files.list({
    q: query,
    fields: 'files(id)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });

  if (res.data.files && res.data.files.length > 0) {
    return res.data.files[0].id;
  }

  // Create folder if not found
  const folderMetadata = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
    parents: [parentId]
  };

  const createRes = await drive.files.create({
    requestBody: folderMetadata,
    fields: 'id',
    supportsAllDrives: true,
  });

  if (!createRes.data.id) throw new Error('Failed to create folder');
  return createRes.data.id;
}

export async function uploadFileToDrive(file: Express.Multer.File): Promise<string> {
  const { clientEmail, privateKey, folderId } = await getDriveConfig();

  if (!clientEmail || !privateKey || !folderId) {
    throw new Error('Google Drive configuration is missing in Settings');
  }

  const drive = getOrCreateDriveInstance(clientEmail, privateKey, ['https://www.googleapis.com/auth/drive.file']);
  
  // Create or get Year and Month folders
  const date = new Date();
  const yearStr = date.getFullYear().toString();
  const monthStr = (date.getMonth() + 1).toString().padStart(2, '0');
  
  const yearFolderId = await getOrCreateFolder(drive, folderId, yearStr);
  const targetFolderId = await getOrCreateFolder(drive, yearFolderId, monthStr);

  const bufferStream = new stream.PassThrough();
  bufferStream.end(file.buffer);

  const fileMetadata = {
    name: `${Date.now()}_${file.originalname}`,
    parents: [targetFolderId],
  };

  const media = {
    mimeType: file.mimetype,
    body: bufferStream,
  };

  const driveRes = await drive.files.create({
    requestBody: fileMetadata,
    media: media,
    fields: 'id, webViewLink, webContentLink',
    supportsAllDrives: true, // Required for Team Drives (Shared Drives)
  });

  const fileId = driveRes.data.id;
  if (!fileId) throw new Error('Failed to upload file to Google Drive');

  // Make it public so anyone can view the image
  await drive.permissions.create({
    fileId: fileId,
    requestBody: {
      role: 'reader',
      type: 'anyone',
    },
    supportsAllDrives: true, // Ensure permissions can be updated on Team Drives
  });

  // Return a relative proxy URL
  return `/api/manager/drive/image/${fileId}`;
}

export async function testDriveConnection(clientEmail: string, privateKey: string, folderId: string): Promise<boolean> {
  const formattedPrivateKey = formatPrivateKey(privateKey);

  const auth = new google.auth.GoogleAuth({
    credentials: {
      client_email: clientEmail,
      private_key: formattedPrivateKey,
    },
    // Adding drive.readonly to check folder existence
    scopes: ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/drive.readonly'],
  });

  const drive = google.drive({ version: 'v3', auth });

  try {
    // Attempt to get the folder metadata
    const response = await drive.files.get({
      fileId: folderId,
      fields: 'id, name, mimeType',
      supportsAllDrives: true,
    });
    
    // Check if it's actually a folder
    if (response.data.mimeType !== 'application/vnd.google-apps.folder') {
      throw new Error('The specified ID is not a folder.');
    }
    
    return true;
  } catch (error: any) {
    throw new Error(error.message || 'Lỗi kết nối tới Google Drive API');
  }
}

export async function getDriveFileStream(fileId: string): Promise<{ stream: any, mimeType: string }> {
  const { clientEmail, privateKey } = await getDriveConfig();

  if (!clientEmail || !privateKey) {
    throw new Error('Google Drive configuration is missing');
  }

  const drive = getOrCreateDriveInstance(clientEmail, privateKey, ['https://www.googleapis.com/auth/drive.readonly']);

  let mimeType = mimeTypeCache.get(fileId);
  if (!mimeType) {
    const metadata = await drive.files.get({
      fileId,
      fields: 'mimeType',
      supportsAllDrives: true,
    });
    const resolvedMimeType: string = metadata.data.mimeType || 'image/jpeg';
    if (mimeTypeCache.size >= 500) {
      const oldestKey = mimeTypeCache.keys().next().value;
      if (oldestKey) mimeTypeCache.delete(oldestKey);
    }
    mimeTypeCache.set(fileId, resolvedMimeType);
    mimeType = resolvedMimeType;
  }

  const response = await drive.files.get({
    fileId,
    alt: 'media',
    supportsAllDrives: true,
  }, { responseType: 'stream' });

  return {
    stream: response.data,
    mimeType: mimeType || 'image/jpeg',
  };
}

async function getDriveClient() {
  const { clientEmail, privateKey, folderId } = await getDriveConfig();

  if (!clientEmail || !privateKey || !folderId) {
    throw new Error('Google Drive configuration is missing in Settings');
  }

  const drive = getOrCreateDriveInstance(clientEmail, privateKey, ['https://www.googleapis.com/auth/drive']);
  const backupFolderId = await getOrCreateFolder(drive, folderId, 'Backups');

  return { drive, backupFolderId };
}

export async function uploadBackupToDrive(filePath: string, fileName: string, mimeType: string) {
  const { drive, backupFolderId } = await getDriveClient();
  const fs = await import('fs');

  const fileMetadata = {
    name: fileName,
    parents: [backupFolderId],
  };

  const media = {
    mimeType: mimeType,
    body: fs.createReadStream(filePath),
  };

  const driveRes = await drive.files.create({
    requestBody: fileMetadata,
    media: media,
    fields: 'id, name, size, webViewLink, createdTime',
    supportsAllDrives: true,
  });

  return driveRes.data;
}

export async function listDriveBackups() {
  const { drive, backupFolderId } = await getDriveClient();

  const query = `'${backupFolderId}' in parents and trashed = false`;
  const res = await drive.files.list({
    q: query,
    fields: 'files(id, name, size, createdTime, webViewLink, mimeType)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
    orderBy: 'createdTime desc',
    pageSize: 30,
  });

  return res.data.files || [];
}

export async function downloadDriveBackup(fileId: string, destPath: string): Promise<void> {
  const { drive } = await getDriveClient();
  const fs = await import('fs');

  const res = await drive.files.get(
    { fileId, alt: 'media', supportsAllDrives: true },
    { responseType: 'stream' }
  );

  return new Promise((resolve, reject) => {
    const dest = fs.createWriteStream(destPath);
    res.data
      .pipe(dest)
      .on('finish', () => resolve())
      .on('error', (err: any) => reject(err));
  });
}

export async function deleteDriveFile(fileId: string): Promise<void> {
  const { drive } = await getDriveClient();
  await drive.files.delete({
    fileId,
    supportsAllDrives: true,
  });
}

export async function cleanupOldBackups(keepCount = 10): Promise<{ deletedCount: number, deletedFiles: string[] }> {
  const files = await listDriveBackups();
  // Filter for db and code backups
  const dbFiles = files.filter((f: any) => f.name && f.name.endsWith('.sql'));
  const codeFiles = files.filter((f: any) => f.name && f.name.endsWith('.tar.gz'));

  const filesToDelete: any[] = [];

  if (dbFiles.length > keepCount) {
    filesToDelete.push(...dbFiles.slice(keepCount));
  }

  if (codeFiles.length > keepCount) {
    filesToDelete.push(...codeFiles.slice(keepCount));
  }

  const deletedFiles: string[] = [];
  for (const file of filesToDelete) {
    try {
      await deleteDriveFile(file.id);
      deletedFiles.push(file.name);
    } catch (err: any) {
      console.error(`Failed to delete old backup ${file.name}:`, err.message);
    }
  }

  return { deletedCount: deletedFiles.length, deletedFiles };
}
