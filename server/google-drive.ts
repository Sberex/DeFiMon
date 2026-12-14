/**
 * Minimal Google Drive client for wallet history files. Uses the owner's OAuth refresh token with the
 * drive.file scope only (DeFiMon can see only files it created). Secrets: GDRIVE_CLIENT_ID,
 * GDRIVE_CLIENT_SECRET, GDRIVE_REFRESH_TOKEN. Error messages never include secret values.
 */
export const DRIVE_FOLDER_NAME = 'DeFiMon wallet history';
export interface DriveCredentials { clientId: string; clientSecret: string; refreshToken: string }
export function driveCredentials(env: NodeJS.ProcessEnv = process.env): DriveCredentials | null {
  const clientId = env.GDRIVE_CLIENT_ID?.trim(), clientSecret = env.GDRIVE_CLIENT_SECRET?.trim(), refreshToken = env.GDRIVE_REFRESH_TOKEN?.trim();
  return clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken } : null;
}
async function googleError(response: Response, step: string) {
  let detail = '';
  try { const body = await response.json(); detail = body.error_description ?? body.error?.message ?? body.error ?? ''; } catch { /* no body */ }
  return new Error(`${step} failed (HTTP ${response.status})${detail ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}
export function createDriveClient(credentials: DriveCredentials, fetcher: typeof fetch = fetch) {
  let token: { value: string; until: number } | undefined, folderId: string | undefined;
  async function accessToken() {
    if (token && token.until > Date.now() + 60_000) return token.value;
    const response = await fetcher('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000), body: new URLSearchParams({ client_id: credentials.clientId, client_secret: credentials.clientSecret, refresh_token: credentials.refreshToken, grant_type: 'refresh_token' }) });
    if (!response.ok) throw await googleError(response, 'Google sign-in (refresh token)');
    const body = await response.json();
    if (typeof body.access_token !== 'string') throw new Error('Google sign-in returned no access token');
    token = { value: body.access_token, until: Date.now() + Number(body.expires_in ?? 3000) * 1000 };
    return token.value;
  }
  async function api(url: string, init: RequestInit, step: string) {
    const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(30000), headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${await accessToken()}` } });
    if (!response.ok) throw await googleError(response, step);
    return response.json();
  }
  async function folder() {
    if (folderId) return folderId;
    const q = `name = '${DRIVE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const found = await api(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q, fields: 'files(id,name)', pageSize: '10' })}`, {}, 'Finding the wallet history folder');
    folderId = found.files?.[0]?.id ?? (await api('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }) }, 'Creating the wallet history folder')).id;
    if (typeof folderId !== 'string') throw new Error('Google Drive returned no folder id');
    return folderId;
  }
  return {
    folder,
    async upload(name: string, content: string): Promise<{ id: string; webViewLink?: string }> {
      const parent = await folder(), boundary = `defimon${Date.now()}`;
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent], mimeType: 'application/json' })}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
      return api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body }, `Uploading ${name}`);
    },
    async exists(name: string): Promise<boolean> {
      const parent = await folder(), safe = name.replace(/['\\]/g, '');
      return !!(await api(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q: `'${parent}' in parents and name = '${safe}' and trashed = false`, fields: 'files(id)', pageSize: '1' })}`, {}, `Checking ${name}`)).files?.length;
    },
    async list(pageSize = 100): Promise<{ id: string; name: string }[]> {
      const parent = await folder();
      return (await api(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q: `'${parent}' in parents and trashed = false`, fields: 'files(id,name)', pageSize: String(pageSize), orderBy: 'name desc' })}`, {}, 'Listing wallet history files')).files ?? [];
    },
  };
}
