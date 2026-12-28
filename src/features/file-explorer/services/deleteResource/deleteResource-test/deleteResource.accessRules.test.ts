/**
 * A resource that a delete leaves in place keeps its own access rule.
 * Runs deleteResource against an in-memory pod with the real access-control
 * code and evaluates the rules the way Web Access Control does.
 */
import { describe, it, expect, vi } from 'vitest';
import { deleteResource } from '../deleteResource-file/deleteResource';
import { writeAcl } from '@/infrastructure/wac/aclManager';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));

const root = 'https://pod.example/';
const owner = `${root}profile/card#me`;
const bob = 'https://bob.example/profile/card#me';
const shared = `${root}shared/`;
const privateFolder = `${shared}private/`;
const diary = `${privateFolder}diary.txt`;

/** `shared/` is readable by Bob with everything below it; `shared/private/` admits only the owner. */
async function seedSharedFolderWithPrivateSubfolder(): Promise<FakePod> {
  const pod = new FakePod(root);
  await writeAcl(`${root}.acl`, root, owner, [], pod.fetch);
  pod.write(diary, 'dear diary');
  await writeAcl(`${shared}.acl`, shared, owner, [bob], pod.fetch);
  await writeAcl(`${privateFolder}.acl`, privateFolder, owner, [], pod.fetch);
  expect(pod.accessModes(bob, diary)).toEqual([]);
  return pod;
}

describe('deleteResource and the access rules of what it leaves in place', () => {
  it('keeps the rule of a container whose listing answered 404 although it exists, so its content stays private', async () => {
    const pod = await seedSharedFolderWithPrivateSubfolder();
    pod.intercept = (request, nth) =>
      request.method === 'GET' && request.url === privateFolder && nth === 1
        ? new Response(null, { status: 404, statusText: 'Not Found' })
        : undefined;

    const result = await deleteResource({ containerUri: shared, fetch: pod.fetch });

    expect(result).toEqual({ ok: false, reason: '409 Conflict' });
    expect(pod.has(diary)).toBe(true);
    expect(pod.has(`${privateFolder}.acl`)).toBe(true);
    expect(pod.accessModes(bob, diary)).toEqual([]);
    expect(pod.accessModes(owner, diary)).toEqual(['Control', 'Read', 'Write']);
  });

  it('keeps the rule of a file whose delete is refused', async () => {
    const pod = await seedSharedFolderWithPrivateSubfolder();
    await writeAcl(`${diary}.acl`, diary, owner, [], pod.fetch);
    pod.intercept = (request) =>
      request.method === 'DELETE' && request.url === diary ? new Response(null, { status: 403, statusText: 'Forbidden' }) : undefined;

    const result = await deleteResource({ containerUri: privateFolder, fetch: pod.fetch });

    expect(result).toEqual({ ok: false, reason: `${diary}: 403 Forbidden` });
    expect(pod.has(`${diary}.acl`)).toBe(true);
    expect(pod.has(`${privateFolder}.acl`)).toBe(true);
  });

  it('deletes everything, rules included, when nothing goes wrong', async () => {
    const pod = await seedSharedFolderWithPrivateSubfolder();

    const result = await deleteResource({ containerUri: shared, fetch: pod.fetch });

    expect(result).toEqual({ ok: true });
    expect(pod.descendants(shared)).toEqual([]);
    expect(pod.has(shared)).toBe(false);
    expect(pod.has(`${shared}.acl`)).toBe(false);
  });

  it('deletes an empty container that the server refuses to delete while it has a rule, on a second try without the rule', async () => {
    const pod = await seedSharedFolderWithPrivateSubfolder();
    pod.intercept = (request) =>
      request.method === 'DELETE' && request.url === privateFolder && pod.has(`${privateFolder}.acl`)
        ? new Response(null, { status: 409, statusText: 'Conflict' })
        : undefined;

    const result = await deleteResource({ containerUri: privateFolder, fetch: pod.fetch });

    expect(result).toEqual({ ok: true });
    expect(pod.has(privateFolder)).toBe(false);
    expect(pod.has(`${privateFolder}.acl`)).toBe(false);
  });
});
