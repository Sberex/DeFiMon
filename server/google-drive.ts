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
export function createDriveClient(credentials: DriveCredentials, fetcher: typeof fetch = fetch, folderName = DRIVE_FOLDER_NAME) {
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
  async function raw(url: string, init: RequestInit, step: string) {
    const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(30000), headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${await accessToken()}` } });
    if (!response.ok) throw await googleError(response, step);
    return response;
  }
  const api = async (url: string, init: RequestInit, step: string) => (await raw(url, init, step)).json();
  async function existingFolder(): Promise<string | undefined> {
    if (folderId) return folderId;
    const q = `name = '${folderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const found = await api(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q, fields: 'files(id,name)', pageSize: '10' })}`, {}, 'Finding the wallet history folder');
    return folderId = found.files?.[0]?.id;
  }
  async function folder() {
    folderId = await existingFolder() ?? (await api('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: folderName, mimeType: 'application/vnd.google-apps.folder' }) }, 'Creating the wallet history folder')).id;
    if (typeof folderId !== 'string') throw new Error('Google Drive returned no folder id');
    return folderId;
  }
  async function bytes(content: Uint8Array, metadata: object, id?:string, type = 'application/gzip'): Promise<{id:string}> {
    const boundary = 'defimon'+crypto.randomUUID();
    const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`, Uint8Array.from(content), `\r\n--${boundary}--`]);
    return api('https://www.googleapis.com/upload/drive/v3/files'+(id?'/'+encodeURIComponent(id):'')+'?uploadType=multipart&fields=id',{method:id?'PATCH':'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body},'Saving compressed data');
  }
  return {
    async uploadBytes(name:string, data:Uint8Array, appProperties:Record<string,string>, type = 'application/gzip') {
      return bytes(data,{name,mimeType:type,parents:[await folder()],appProperties},undefined,type);
    },
    async replaceBytes(id:string,data:Uint8Array,appProperties:Record<string,string>, type = 'application/gzip') {
      await bytes(data,{appProperties},id,type);
    },
    async downloadBytes(id:string) {
      const response=await raw('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?alt=media',{},'Downloading compressed data');
      return new Uint8Array(await response.arrayBuffer());
    },
    async confirmBytes(id:string,appProperties:Record<string,string>){
      await api('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?fields=id',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({appProperties})},'Confirming compressed data');
    },
    folder,
    async upload(name: string, content: string, appProperties?: Record<string, string>): Promise<{ id: string; webViewLink?: string }> {
      const parent = await folder(), boundary = `defimon${Date.now()}`;
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent], mimeType: 'application/json', ...(appProperties ? { appProperties } : {}) })}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
      return api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body }, `Uploading ${name}`);
    },
    /** The newest non-trashed file with this exact name in the folder, with its Drive version number. */
    async find(name: string): Promise<{ id: string; version: string } | null> {
      const parent = await folder(), safe = name.replace(/['\\]/g, '');
      const file = (await api(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q: `'${parent}' in parents and name = '${safe}' and trashed = false`, fields: 'files(id,version)', orderBy: 'modifiedTime desc', pageSize: '1' })}`, {}, `Finding ${name}`)).files?.[0];
      return file ? { id: file.id, version: String(file.version) } : null;
    },
    /** Like `find`, for a reader that must not create the folder: null while the folder is not there. */
    async peek(name: string): Promise<{ id: string; version: string } | null> { return await existingFolder() ? this.find(name) : null; },
    async download(id: string): Promise<string> { return (await raw(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`, { cache: 'no-store' }, 'Downloading a data file')).text(); },
    async update(id: string, content: string): Promise<void> { await api(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: content }, 'Updating a data file'); },
    /** Deletes a file for good, with its earlier versions. Nothing goes to the trash. */
    async remove(id: string): Promise<void> { await raw(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Deleting a data file'); },
    /** Replaces a file's content and sets app properties (Drive keeps the same file id and name). */
    async replace(id: string, content: string, appProperties: Record<string, string>): Promise<void> {
      const boundary = `defimon${Date.now()}`;
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ appProperties })}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
      await api(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=multipart&fields=id`, { method: 'PATCH', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body }, 'Rewriting a wallet history file');
    },
    /** Every non-trashed file in the folder whose name contains `text`, with size and app properties (all pages, at most `limit`). */
    async listDetailed(text: string, limit = 20000): Promise<{ id: string; name: string; size?: string; appProperties?: Record<string, string> }[]> {
      const parent = await folder(), safe = text.replace(/['\\]/g, ''), out: { id: string; name: string; size?: string; appProperties?: Record<string, string> }[] = [];
      let pageToken = '';
      do {
        const page = await api(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q: `'${parent}' in parents and trashed = false${safe ? ` and name contains '${safe}'` : ''}`, fields: 'nextPageToken,files(id,name,size,appProperties)', pageSize: '1000', ...(pageToken ? { pageToken } : {}) })}`, {}, 'Listing wallet history files');
        out.push(...(page.files ?? []));
        pageToken = page.nextPageToken ?? '';
      } while (pageToken && out.length < limit);
      return out;
    },
    async exists(name: string): Promise<boolean> {
      const parent = await folder(), safe = name.replace(/['\\]/g, '');
      return !!(await api(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q: `'${parent}' in parents and name = '${safe}' and trashed = false`, fields: 'files(id)', pageSize: '1' })}`, {}, `Checking ${name}`)).files?.length;
    },
    /** Every non-trashed file in the folder whose name contains `text` (all pages, at most `limit`). */
    async listContaining(text: string, limit = 20000): Promise<{ id: string; name: string; version?: string }[]> {
      const parent = await folder(), safe = text.replace(/['\\]/g, ''), out: { id: string; name: string; version?: string }[] = [];
      let pageToken = '';
      do {
        const page = await api(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q: `'${parent}' in parents and name contains '${safe}' and trashed = false`, fields: 'nextPageToken,files(id,name,version)', pageSize: '1000', ...(pageToken ? { pageToken } : {}) })}`, {}, 'Listing wallet history files');
        out.push(...(page.files ?? []));
        pageToken = page.nextPageToken ?? '';
      } while (pageToken && out.length < limit);
      return out;
    },
    async list(pageSize = 100): Promise<{ id: string; name: string }[]> {
      const parent = await folder();
      return (await api(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q: `'${parent}' in parents and trashed = false`, fields: 'files(id,name)', pageSize: String(pageSize), orderBy: 'name desc' })}`, {}, 'Listing wallet history files')).files ?? [];
    },
  };
}
