import { createClient } from '@supabase/supabase-js';
import { sanitizeSvgMarkup } from '../src/lib/noteSchema.js';
import { getBearerToken, getPaymentAdminClient, parseRequestBody, sanitizeErrorMessage, sendJson } from './_payment.js';
import { isRateLimited } from './_rateLimit.js';

export function isSafeRemoteNoteUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const RATE_WINDOW_MS = 60_000;
const MAX_COMMITS_PER_USER = 30;
const MAX_READS_PER_USER = 90;
const ADMIN_ROLES = new Set(['admin', 'super_admin']);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeSlugSegment(value, fallback = 'untitled') {
  const clean = String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean ? clean.slice(0, 80) : fallback;
}

function getGithubNotesConfig() {
  const token = (process.env.GITHUB_NOTES_TOKEN || '').trim();
  const owner = (process.env.GITHUB_NOTES_OWNER || '').trim();
  const repo = (process.env.GITHUB_NOTES_REPO || '').trim();
  const branch = (process.env.GITHUB_NOTES_BRANCH || 'main').trim() || 'main';
  const rawBasePath = (process.env.GITHUB_NOTES_BASE_PATH || 'notes').trim();
  const basePath = rawBasePath.replace(/^\/+|\/+$/g, '') || 'notes';
  return {
    token,
    owner,
    repo,
    branch,
    basePath,
    configured: Boolean(token && owner && repo)
  };
}

function encodeGithubPath(repoPath) {
  return String(repoPath || '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function normalizeExplicitRepoPath(explicitPath, basePath) {
  if (!explicitPath || typeof explicitPath !== 'string') return '';
  const cleaned = explicitPath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..' && /^[a-zA-Z0-9._-]+$/.test(s));
  if (cleaned.length < 2) return '';
  const normalized = cleaned.join('/');
  if (!normalized.endsWith('.json')) return '';
  if (basePath && !normalized.startsWith(`${basePath}/`) && !normalized.startsWith('notes/')) {
    return `${basePath}/${normalized}`;
  }
  return normalized;
}

function buildRepoFilePath({ basePath, examSlug, chapterSlug, fileName, explicitPath }) {
  const safeExplicit = normalizeExplicitRepoPath(explicitPath, basePath);
  if (safeExplicit) {
    return safeExplicit;
  }
  const examSeg = sanitizeSlugSegment(examSlug, 'general-exam');
  const chapterBase = sanitizeSlugSegment(fileName ? String(fileName).replace(/\.json$/i, '') : chapterSlug, 'chapter-notes');
  return `${basePath}/${examSeg}/${chapterBase}.json`;
}

function stripDangerousSvgMarkup(svgMarkup) {
  return sanitizeSvgMarkup(svgMarkup);
}

function normalizeStructuredNotePayload(rawNote, fallbackTitle = 'Chapter Notes') {
  const source = typeof rawNote === 'string' ? JSON.parse(rawNote) : rawNote;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('Structured note JSON must be a valid JSON object.');
  }
  const rawBlocks = Array.isArray(source.blocks)
    ? source.blocks
    : Array.isArray(source.sections)
      ? source.sections
      : Array.isArray(source.content)
        ? source.content
        : null;

  if (!rawBlocks || rawBlocks.length === 0) {
    throw new Error('Note JSON must contain a non-empty "blocks" array.');
  }

  const normalizedBlocks = rawBlocks
    .map((block, index) => {
      if (!block || typeof block !== 'object') return null;
      const type = String(block.type || 'paragraph').trim().toLowerCase();
      if (type === 'svg') {
        const sanitizedSvg = stripDangerousSvgMarkup(block.svg || block.markup || block.content || '');
        if (!sanitizedSvg) {
          throw new Error(`Block #${index + 1} (svg) has empty or unsafe SVG markup.`);
        }
        return {
          ...block,
          type: 'svg',
          svg: sanitizedSvg
        };
      }
      return { ...block, type };
    })
    .filter(Boolean);

  if (normalizedBlocks.length === 0) {
    throw new Error('Note JSON contains no valid blocks.');
  }

  const title_hi = typeof source.title_hi === 'string' ? source.title_hi.trim() : '';
  const title = String(source.title || title_hi || fallbackTitle || 'Chapter Notes').trim() || 'Chapter Notes';
  return {
    schema_version: Number(source.schema_version || 1),
    title,
    title_hi,
    subtitle: typeof source.subtitle === 'string' ? source.subtitle.trim() : '',
    subtitle_hi: typeof source.subtitle_hi === 'string' ? source.subtitle_hi.trim() : '',
    subject: typeof source.subject === 'string' ? source.subject.trim() : '',
    subject_hi: typeof source.subject_hi === 'string' ? source.subject_hi.trim() : '',
    exam: typeof source.exam === 'string' ? source.exam.trim() : '',
    exam_hi: typeof source.exam_hi === 'string' ? source.exam_hi.trim() : '',
    chapter: typeof source.chapter === 'string' ? source.chapter.trim() : '',
    chapter_hi: typeof source.chapter_hi === 'string' ? source.chapter_hi.trim() : '',
    language: source.language === 'hi' || source.language === 'bilingual' ? source.language : 'en',
    updated_at: new Date().toISOString(),
    blocks: normalizedBlocks
  };
}

async function fetchGithubJson({ owner, repo, branch, repoPath, token }) {
  const encodedPath = encodeGithubPath(repoPath);
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
  const resp = await fetch(apiUrl, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'Zyvra-Notes-Storage',
      'X-GitHub-Api-Version': '2022-11-28'
    }
  });
  if (resp.status === 404) {
    return { exists: false, sha: null, content: null };
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.message || `GitHub API error (${resp.status}).`);
  }
  let parsed = null;
  if (data?.content && data.encoding === 'base64') {
    const rawStr = Buffer.from(String(data.content).replace(/\n/g, ''), 'base64').toString('utf8');
    parsed = JSON.parse(rawStr);
  }
  return { exists: true, sha: data?.sha || null, content: parsed };
}

function getSupabaseUserClient(accessToken) {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey) {
    throw new Error('Supabase configuration is missing.');
  }
  return createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } }
  });
}

async function checkIsAdmin(adminClient, userId) {
  const { data: profile, error } = await adminClient
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return ADMIN_ROLES.has(String(profile?.role || '').toLowerCase());
}

export async function handleNotesGithub(req, res) {
  const isWebStandard = typeof res === 'undefined' || typeof res?.status !== 'function';
  const respond = (status, payload) => {
    if (isWebStandard) {
      return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }
    if (typeof res?.setHeader === 'function') res.setHeader('Cache-Control', 'no-store');
    return sendJson(res, status, payload);
  };

  const method = (req?.method || 'POST').toUpperCase();
  if (!['POST', 'GET', 'DELETE'].includes(method)) {
    return respond(405, { error: 'Method Not Allowed' });
  }

  try {
    let body = {};
    if (method === 'POST' || method === 'DELETE') {
      body = await parseRequestBody(req).catch(() => ({}));
      if ((!body || Object.keys(body).length === 0) && typeof req?.url === 'string') {
        const parsedUrl = new URL(req.url, 'https://www.zyvra.me');
        body = Object.fromEntries(parsedUrl.searchParams.entries());
      }
    } else if (req?.query) {
      body = req.query;
    } else if (typeof req?.url === 'string') {
      const parsedUrl = new URL(req.url, 'https://www.zyvra.me');
      body = Object.fromEntries(parsedUrl.searchParams.entries());
    }

    const action = String(
      body?.action || (method === 'GET' ? 'read' : method === 'DELETE' ? 'delete' : 'status')
    ).trim().toLowerCase();
    const ghConfig = getGithubNotesConfig();

    const accessToken = getBearerToken(req);
    const adminClient = getPaymentAdminClient();

    // ACTION 1: Server-side read of structured note JSON (respects Free Preview + strict notes access rules)
    if (action === 'read' || action === 'read_note') {
      const resourceId = String(body?.resourceId || body?.resource_id || '').trim();
      const explicitRepoPath = String(body?.path || body?.githubPath || '').trim();
      let isAdmin = false;
      let userId = null;

      if (accessToken) {
        try {
          const userClient = getSupabaseUserClient(accessToken);
          const { data: userData } = await userClient.auth.getUser(accessToken);
          userId = userData?.user?.id || null;
          if (userId) {
            isAdmin = await checkIsAdmin(adminClient, userId);
          }
        } catch {
          userId = null;
        }
      }

      if (resourceId) {
        if (!UUID_REGEX.test(resourceId)) {
          return respond(400, { error: 'Valid resourceId is required.' });
        }

        const { data: resRow, error: resErr } = await adminClient
          .from('chapter_resources')
          .select('id, chapter_id, title, is_free_preview, file_url, raw_url, github_path, storage_provider, note_format, status')
          .eq('id', resourceId)
          .maybeSingle();

        if (resErr) throw resErr;
        if (!resRow) {
          return respond(404, { error: 'Note resource not found.' });
        }

        if (!isAdmin) {
          const validNoteStatuses = new Set(['published', 'active', 'live', 'available']);
          const validChapterStatuses = new Set(['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon']);
          const noteStatus = String(resRow.status || '').toLowerCase();
          if (!validNoteStatuses.has(noteStatus)) {
            return respond(403, { error: 'This note is not published yet.' });
          }
          const { data: chapRow } = await adminClient
            .from('chapters')
            .select('status, folder_id')
            .eq('id', resRow.chapter_id)
            .maybeSingle();
          const chapStatus = String(chapRow?.status || '').toLowerCase();
          if (!chapRow || !validChapterStatuses.has(chapStatus)) {
            return respond(403, { error: 'This chapter note is not published yet.' });
          }
          if (chapRow.folder_id) {
            const { data: folderRow } = await adminClient
              .from('folders')
              .select('status, exam_id')
              .eq('id', chapRow.folder_id)
              .maybeSingle();
            const folderStatus = String(folderRow?.status || '').toLowerCase();
            if (!folderRow || !validChapterStatuses.has(folderStatus)) {
              return respond(403, { error: 'This folder note is not published yet.' });
            }
            if (folderRow.exam_id) {
              const { data: examRow } = await adminClient
                .from('exams')
                .select('status')
                .eq('id', folderRow.exam_id)
                .maybeSingle();
              const examStatus = String(examRow?.status || '').toLowerCase();
              if (!examRow || !validChapterStatuses.has(examStatus)) {
                return respond(403, { error: 'This exam note is not published yet.' });
              }
            }
          }
        }

        let allowed = Boolean(isAdmin || resRow.is_free_preview);
        if (!allowed) {
          if (!userId) {
            return respond(401, { error: 'Please sign in to read this chapter note.' });
          }
          if (await isRateLimited({ scope: 'notes_read', key: userId, windowMs: RATE_WINDOW_MS, maxHits: MAX_READS_PER_USER, adminClient })) {
            return respond(429, { error: 'Too many note requests. Please wait a moment.' });
          }
          const { data: hasAccess, error: accessErr } = await adminClient.rpc('user_has_chapter_notes_access', {
            p_user_id: userId,
            p_chapter_id: resRow.chapter_id
          });
          if (accessErr) throw accessErr;
          allowed = Boolean(hasAccess);
        }

        if (!allowed) {
          return respond(403, { error: 'Purchase Chapter Notes or an eligible pass to open this note.' });
        }

        const repoPathToRead = resRow.github_path || explicitRepoPath;
        if (repoPathToRead && ghConfig.configured) {
          const fetched = await fetchGithubJson({
            owner: ghConfig.owner,
            repo: ghConfig.repo,
            branch: ghConfig.branch,
            repoPath: repoPathToRead,
            token: ghConfig.token
          });
          if (fetched.exists && fetched.content) {
            return respond(200, {
              ok: true,
              source: 'github_api',
              path: repoPathToRead,
              sha: fetched.sha,
              note: fetched.content
            });
          }
        }

        const candidateUrl = resRow.raw_url || resRow.file_url;
        if (candidateUrl && isSafeRemoteNoteUrl(candidateUrl)) {
          const remoteResp = await fetch(candidateUrl);
          if (remoteResp.ok) {
            const remoteJson = await remoteResp.json();
            return respond(200, {
              ok: true,
              source: 'remote_url',
              url: candidateUrl,
              note: remoteJson
            });
          }
        }

        return respond(404, { error: 'Structured note JSON could not be retrieved.' });
      }

      // Direct path read without resourceId: Admin only
      if (!userId || !isAdmin) {
        return respond(403, { error: 'Admin privileges required for direct GitHub path reads.' });
      }
      if (!ghConfig.configured) {
        return respond(503, { error: 'GitHub Notes environment variables are not configured on the server.' });
      }
      if (!explicitRepoPath) {
        return respond(400, { error: 'GitHub file path is required.' });
      }
      const fetched = await fetchGithubJson({
        owner: ghConfig.owner,
        repo: ghConfig.repo,
        branch: ghConfig.branch,
        repoPath: explicitRepoPath,
        token: ghConfig.token
      });
      if (!fetched.exists || !fetched.content) {
        return respond(404, { error: 'Note JSON not found at the specified GitHub path.' });
      }
      return respond(200, {
        ok: true,
        source: 'github_api',
        path: explicitRepoPath,
        sha: fetched.sha,
        note: fetched.content
      });
    }

    // All write / admin inspection actions require authenticated Admin session
    if (!accessToken) {
      return respond(401, { error: 'Authentication required.' });
    }
    const userClient = getSupabaseUserClient(accessToken);
    const { data: userData, error: userErr } = await userClient.auth.getUser(accessToken);
    if (userErr || !userData?.user) {
      return respond(401, { error: 'Session expired. Please sign in again.' });
    }
    const userId = userData.user.id;
    const isAdmin = await checkIsAdmin(adminClient, userId);
    if (!isAdmin) {
      return respond(403, { error: 'Admin privileges required to manage GitHub chapter notes.' });
    }

    if (action === 'status') {
      return respond(200, {
        ok: true,
        configured: ghConfig.configured,
        owner: ghConfig.owner || null,
        repo: ghConfig.repo || null,
        branch: ghConfig.branch,
        basePath: ghConfig.basePath
      });
    }

    if (action === 'commit' || action === 'github_notes_commit') {
      if (!ghConfig.configured) {
        return respond(503, {
          error: 'GitHub Notes storage is not configured (missing GITHUB_NOTES_TOKEN, GITHUB_NOTES_OWNER, or GITHUB_NOTES_REPO).'
        });
      }

      if (await isRateLimited({ scope: 'notes_github_commit', key: userId, windowMs: RATE_WINDOW_MS, maxHits: MAX_COMMITS_PER_USER, adminClient })) {
        return respond(429, { error: 'Too many GitHub commits in a short window. Please wait a moment.' });
      }

      const normalizedNote = normalizeStructuredNotePayload(body?.noteJson ?? body?.note, body?.title);
      const repoPath = buildRepoFilePath({
        basePath: ghConfig.basePath,
        examSlug: body?.examSlug || normalizedNote.exam,
        chapterSlug: body?.chapterSlug || normalizedNote.chapter,
        fileName: body?.fileName,
        explicitPath: body?.path || body?.githubPath
      });

      const existing = await fetchGithubJson({
        owner: ghConfig.owner,
        repo: ghConfig.repo,
        branch: ghConfig.branch,
        repoPath,
        token: ghConfig.token
      });

      const jsonBody = `${JSON.stringify(normalizedNote, null, 2)}\n`;
      const encodedPath = encodeGithubPath(repoPath);
      const putUrl = `https://api.github.com/repos/${encodeURIComponent(ghConfig.owner)}/${encodeURIComponent(ghConfig.repo)}/contents/${encodedPath}`;
      const commitMessage = String(
        body?.commitMessage ||
        `${existing.exists ? 'Update' : 'Add'} chapter notes: ${normalizedNote.title} (${repoPath})`
      ).slice(0, 180);

      const putResp = await fetch(putUrl, {
        method: 'PUT',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${ghConfig.token}`,
          'Content-Type': 'application/json',
          'User-Agent': 'Zyvra-Notes-Storage',
          'X-GitHub-Api-Version': '2022-11-28'
        },
        body: JSON.stringify({
          message: commitMessage,
          content: Buffer.from(jsonBody, 'utf8').toString('base64'),
          branch: ghConfig.branch,
          ...(existing.sha ? { sha: existing.sha } : {})
        })
      });

      const putData = await putResp.json().catch(() => ({}));
      if (!putResp.ok) {
        throw new Error(putData?.message || `Failed to commit chapter notes to GitHub (${putResp.status}).`);
      }

      const rawUrl = `https://raw.githubusercontent.com/${ghConfig.owner}/${ghConfig.repo}/${ghConfig.branch}/${repoPath}`;
      const jsdelivrUrl = `https://cdn.jsdelivr.net/gh/${ghConfig.owner}/${ghConfig.repo}@${ghConfig.branch}/${repoPath}`;
      const sha = putData?.content?.sha || existing.sha || null;

      return respond(200, {
        ok: true,
        path: repoPath,
        sha,
        rawUrl,
        jsdelivrUrl,
        recommendedUrl: jsdelivrUrl,
        branch: ghConfig.branch,
        blockCount: normalizedNote.blocks.length,
        metadata: {
          schema_version: normalizedNote.schema_version,
          title: normalizedNote.title,
          title_hi: normalizedNote.title_hi || '',
          block_count: normalizedNote.blocks.length,
          github_path: repoPath,
          raw_url: rawUrl,
          jsdelivr_url: jsdelivrUrl,
          sha,
          last_synced_at: normalizedNote.updated_at
        }
      });
    }

    if (action === 'delete' || action === 'github_notes_delete') {
      const resourceId = String(body?.resourceId || body?.resource_id || '').trim();
      const rawExplicitPath = String(body?.path || body?.githubPath || body?.github_path || '').trim();
      const explicitRepoPath = normalizeExplicitRepoPath(rawExplicitPath, ghConfig.basePath);

      if (!resourceId && !explicitRepoPath) {
        return respond(400, { error: 'resourceId or a valid GitHub path is required to delete a note.' });
      }
      if (resourceId && !UUID_REGEX.test(resourceId)) {
        return respond(400, { error: 'Valid resourceId is required.' });
      }

      if (await isRateLimited({ scope: 'notes_github_delete', key: userId, windowMs: RATE_WINDOW_MS, maxHits: MAX_COMMITS_PER_USER, adminClient })) {
        return respond(429, { error: 'Too many delete requests in a short window. Please wait a moment.' });
      }

      let resRow = null;
      if (resourceId) {
        const { data: foundRow, error: findErr } = await adminClient
          .from('chapter_resources')
          .select('id, chapter_id, title, file_url, raw_url, github_path, storage_provider, metadata')
          .eq('id', resourceId)
          .maybeSingle();
        if (findErr) throw findErr;
        if (!foundRow && !explicitRepoPath) {
          return respond(404, { error: 'Note resource not found.' });
        }
        resRow = foundRow;
      }

      const repoPathToDelete = normalizeExplicitRepoPath(
        resRow?.github_path || resRow?.metadata?.github_path || explicitRepoPath,
        ghConfig.basePath
      );

      let githubDeleted = false;
      let githubMissing = false;

      if (repoPathToDelete) {
        if (!ghConfig.configured) {
          if (resRow?.storage_provider === 'github' || !resRow) {
            return respond(503, {
              error: 'GitHub Notes storage is not configured (missing GITHUB_NOTES_TOKEN, GITHUB_NOTES_OWNER, or GITHUB_NOTES_REPO).'
            });
          }
        } else {
          const existing = await fetchGithubJson({
            owner: ghConfig.owner,
            repo: ghConfig.repo,
            branch: ghConfig.branch,
            repoPath: repoPathToDelete,
            token: ghConfig.token
          });
          const targetSha = existing.sha || (typeof body?.sha === 'string' ? body.sha.trim() : '');

          if (!existing.exists || !targetSha) {
            githubMissing = true;
          } else {
            const encodedPath = encodeGithubPath(repoPathToDelete);
            const deleteUrl = `https://api.github.com/repos/${encodeURIComponent(ghConfig.owner)}/${encodeURIComponent(ghConfig.repo)}/contents/${encodedPath}`;
            const commitMessage = String(
              body?.commitMessage ||
              `Delete chapter notes: ${resRow?.title || repoPathToDelete}`
            ).slice(0, 180);

            const delResp = await fetch(deleteUrl, {
              method: 'DELETE',
              headers: {
                Accept: 'application/vnd.github+json',
                Authorization: `Bearer ${ghConfig.token}`,
                'Content-Type': 'application/json',
                'User-Agent': 'Zyvra-Notes-Storage',
                'X-GitHub-Api-Version': '2022-11-28'
              },
              body: JSON.stringify({
                message: commitMessage,
                sha: targetSha,
                branch: ghConfig.branch
              })
            });

            if (delResp.status === 404) {
              githubMissing = true;
            } else {
              const delData = await delResp.json().catch(() => ({}));
              if (!delResp.ok) {
                throw new Error(delData?.message || `Failed to delete chapter notes from GitHub (${delResp.status}).`);
              }
              githubDeleted = true;
            }
          }
        }
      }

      if (resRow?.file_url && !/^https?:\/\//i.test(resRow.file_url) && adminClient?.storage?.from) {
        try {
          await adminClient.storage.from('chapter-resources').remove([resRow.file_url]);
        } catch {
          // Non-fatal if storage object was already removed
        }
      }

      if (resRow?.id) {
        const { error: delDbErr } = await adminClient
          .from('chapter_resources')
          .delete()
          .eq('id', resRow.id);
        if (delDbErr) throw delDbErr;
      }

      return respond(200, {
        ok: true,
        deletedResourceId: resRow?.id || null,
        deletedPath: repoPathToDelete || null,
        githubDeleted,
        githubMissing
      });
    }

    return respond(400, { error: 'Unsupported notes-github action.' });
  } catch (err) {
    console.error('notes-github error:', err);
    return respond(err?.statusCode || 500, {
      error: sanitizeErrorMessage(err, 'Unable to process GitHub notes request.')
    });
  }
}
