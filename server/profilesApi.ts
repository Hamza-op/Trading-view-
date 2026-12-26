import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { DATA_DIR } from '../scripts/data/db.ts';
import type { UserProfileData, UserProfileSummary } from '../src/data/types.ts';
import {
  getAvatarColor,
  isValidUsername,
  normalizeUsername,
  validateProfilePayload,
} from '../src/data/profileStorage.ts';

export const PROFILES_DIR = path.join(DATA_DIR, 'profiles');

function ensureProfilesDir(dir = PROFILES_DIR): void {
  fs.mkdirSync(dir, { recursive: true });
}

function getProfileFilePath(username: string, dir = PROFILES_DIR): string | null {
  const norm = normalizeUsername(username);
  if (!isValidUsername(norm)) return null;
  const resolved = path.resolve(dir, `${norm}.json`);
  const base = path.resolve(dir);
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

export function registerProfilesApi(app: Express, profilesDir = PROFILES_DIR): void {
  app.get('/api/profiles', (_req: Request, res: Response) => {
    try {
      ensureProfilesDir(profilesDir);
      const files = fs.readdirSync(profilesDir).filter((f) => f.endsWith('.json'));
      const profiles: UserProfileSummary[] = [];
      for (const file of files) {
        try {
          const raw = fs.readFileSync(path.join(profilesDir, file), 'utf8');
          const parsed = validateProfilePayload(JSON.parse(raw), file.slice(0, -5));
          if (!parsed) continue;
          profiles.push({
            username: parsed.username,
            displayName: parsed.displayName,
            avatarColor: parsed.avatarColor || getAvatarColor(parsed.username),
            updatedAt: parsed.updatedAt,
            source: 'server',
          });
        } catch {
          // Skip malformed profile file
        }
      }
      profiles.sort((a, b) => b.updatedAt - a.updatedAt);
      res.setHeader('Cache-Control', 'no-cache');
      res.json({ profiles });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list profiles',
      });
    }
  });

  app.get('/api/profiles/:username', (req: Request, res: Response) => {
    const filePath = getProfileFilePath(String(req.params.username ?? ''), profilesDir);
    if (!filePath) {
      res.status(400).json({ error: 'Invalid username format (2-24 chars: a-z, 0-9, -, _)' });
      return;
    }
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Profile not found' });
      return;
    }
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = validateProfilePayload(JSON.parse(raw), String(req.params.username));
      if (!parsed) {
        res.status(500).json({ error: 'Stored profile data is corrupted' });
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.json({ profile: parsed });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load profile',
      });
    }
  });

  app.put('/api/profiles/:username', (req: Request, res: Response) => {
    const norm = normalizeUsername(String(req.params.username ?? ''));
    const filePath = getProfileFilePath(norm, profilesDir);
    if (!filePath) {
      res.status(400).json({ error: 'Invalid username format (2-24 chars: a-z, 0-9, -, _)' });
      return;
    }

    const validated = validateProfilePayload(req.body, norm);
    if (!validated) {
      res.status(400).json({ error: 'Invalid profile payload' });
      return;
    }

    const toSave: UserProfileData = {
      ...validated,
      username: norm,
      updatedAt: validated.updatedAt || Date.now(),
    };
    const forceOverwrite = req.query.force === '1' || req.query.force === 'true';
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;

    try {
      ensureProfilesDir(profilesDir);
      if (!forceOverwrite && fs.existsSync(filePath)) {
        try {
          const existingRaw = fs.readFileSync(filePath, 'utf8');
          const existing = validateProfilePayload(JSON.parse(existingRaw), norm);
          if (existing && existing.updatedAt > toSave.updatedAt) {
            res.status(409).json({
              error: 'A newer version of this profile already exists on the server',
              serverUpdatedAt: existing.updatedAt,
            });
            return;
          }
        } catch {
          // Existing file unreadable/corrupt; allow overwrite
        }
      }
      fs.writeFileSync(tmpPath, JSON.stringify(toSave), 'utf8');
      fs.renameSync(tmpPath, filePath);
      res.json({ ok: true, username: norm, updatedAt: toSave.updatedAt });
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup errors
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to save profile',
      });
    }
  });

  app.delete('/api/profiles/:username', (req: Request, res: Response) => {
    const filePath = getProfileFilePath(String(req.params.username ?? ''), profilesDir);
    if (!filePath) {
      res.status(400).json({ error: 'Invalid username' });
      return;
    }
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete profile',
      });
    }
  });
}
