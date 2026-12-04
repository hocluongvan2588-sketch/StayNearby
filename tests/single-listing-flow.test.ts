/**
 * One listing-creation flow, not two.
 *
 * The console used to ship a step-by-step wizard at /host/listings/new
 * alongside the section editor: its own client components, its own draft
 * store (`stay_drafts`), its own three API routes, plus a "Wizard cũ" button
 * and an in-progress-drafts section on /host/listings so hosts could enter
 * the old flow by accident. Two flows meant two places to fix every field,
 * two draft mechanisms to explain, and a button whose own tooltip admitted
 * it existed "để test".
 *
 * The wizard is gone; this test is the lock on the door. It pins the
 * filesystem shape (no /new route, no drafts API, no wizard components) and
 * the console copy (no wizard entry point, no draft resume section), so the
 * second flow cannot creep back in a file at a time.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(process.cwd());
const read = (p: string) => readFileSync(join(root, p), 'utf-8');

describe('the legacy step wizard is fully removed', () => {
  it('has no route, no API and no component left behind', () => {
    expect(existsSync(join(root, 'src/app/host/listings/new'))).toBe(false);
    expect(existsSync(join(root, 'src/app/api/host/drafts'))).toBe(false);
    expect(existsSync(join(root, 'src/components/host/HostListingWizardClient.tsx'))).toBe(false);
    expect(
      existsSync(join(root, 'src/components/host/HostListingWizardCreateClient.tsx'))
    ).toBe(false);
  });

  it('keeps the editor as the only creation flow', () => {
    // The create entry starts a real draft stay and drops the host straight
    // into the same editor used for existing listings.
    const create = read('src/app/host/listings/create/page.tsx');
    expect(create).toContain('createDraftStay');
    expect(create).toContain('redirect(`/host/listings/${stayId}`)');

    // The console module no longer carries the wizard's draft store.
    const consoleModule = read('src/modules/host-console.ts');
    for (const fn of ['getHostDrafts', 'saveHostDraft', 'deleteHostDraft', 'publishHostDraft']) {
      expect(consoleModule).not.toContain(`export async function ${fn}`);
    }
  });

  it('offers hosts no way back into the old flow from the listings page', () => {
    const client = read('src/components/host/HostListingsClient.tsx');
    expect(client).not.toContain('/host/listings/new');
    expect(client).not.toContain('Wizard cũ');
    expect(client).not.toContain('Legacy wizard');
    expect(client).not.toContain('initialDrafts');
    expect(client).not.toContain('Bản nháp đang tạo dở');
    expect(client).not.toContain('In-progress Drafts');
    // The empty state points at the editor, not at a seven-step wizard.
    expect(client).toContain('trình soạn thảo theo mục');
    expect(client).toContain('section-based editor');

    const page = read('src/app/host/listings/page.tsx');
    expect(page).not.toContain('getHostDrafts');
    expect(page).not.toContain('initialDrafts');
  });
});
