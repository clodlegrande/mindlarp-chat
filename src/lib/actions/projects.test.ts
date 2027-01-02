import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteProject, deleteProjectFile } from './projects';

const db = vi.hoisted(() => ({
  remove: vi.fn(),
  delete: vi.fn(),
  limit: vi.fn(),
  maybeSingle: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', () => ({
  requireUser: async () => ({
    supabase: {
      schema: () => ({ from: () => ({ ...db, select: () => ({ eq: () => db }) }) }),
      storage: { from: () => ({ remove: db.remove }) },
    },
  }),
}));

describe('project file cleanup', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = { storage_path: 'user/file', project_id: 'project' };
    db.limit.mockResolvedValue({ data: [file] });
    db.maybeSingle.mockResolvedValue({ data: file });
    db.delete.mockReturnValue({ eq: async () => ({ error: null }) });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it('retains the project when its file list is unavailable', async () => {
    db.limit.mockResolvedValue({ error: { message: 'offline' } });
    expect((await deleteProject('project')).ok).toBe(false);
    expect(db.remove).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();
  });
  it.each([deleteProject, deleteProjectFile])(
    'retains database records on storage failure in %p',
    async (remove) => {
      db.remove.mockResolvedValue({ error: { message: 'offline' } });
      expect((await remove('id')).ok).toBe(false);
      expect(db.remove).toHaveBeenCalledWith(['user/file']);
      expect(db.delete).not.toHaveBeenCalled();
    },
  );
  it('deletes the record after successful cleanup', async () => {
    db.remove.mockResolvedValue({ error: null });
    expect((await deleteProjectFile('file')).ok).toBe(true);
    expect(db.remove).toHaveBeenCalledBefore(db.delete);
  });
});
