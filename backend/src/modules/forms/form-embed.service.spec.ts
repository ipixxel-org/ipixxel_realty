import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../../database/prisma.service';
import {
  authorizeEmbedSubmission,
  EMBED_TOKEN_TTL_SECONDS,
  signEmbedToken,
  verifyEmbedToken,
} from '../../common/utils/form-embed.util';
import { FormEmbedService } from './form-embed.service';
import { orgOf } from './org-form-embed.controller';
import type { HostCheck } from './embed-domain-verifier';

interface Form {
  id: string;
  orgId: string | null;
  name: string;
  content: { id: string; embed: { id: string } };
}
interface Row {
  id: string;
  formId: string;
  orgId: string | null;
  domain: string;
  token: string;
  verifiedHosts: string[];
  verifiedAt: Date | null;
  lastCheckedAt: Date | null;
  createdAt: Date;
}
type Where = Partial<Row> & {
  OR?: unknown[];
  verifiedAt?: unknown;
};

const form = (id: string, orgId: string | null, embedId: string): Form => ({
  id,
  orgId,
  name: id,
  content: { id: `content-${id}`, embed: { id: embedId } },
});

/** Just enough of Prisma, with real filtering so owner scoping is tested. */
function fakePrisma() {
  const forms: Form[] = [
    form('form-a', 'org-a', 'emb-a'),
    form('form-a2', 'org-a', 'emb-a2'),
    form('form-b', 'org-b', 'emb-b'),
    form('form-admin', null, 'emb-admin'),
    // Every org's sample forms start with the same ids.
    form('sample-a', 'org-a', 'emb-site-visit'),
    form('sample-b', 'org-b', 'emb-site-visit'),
  ];
  const rows: Row[] = [];
  let created = 0;
  const locks: string[] = [];
  const orgs: Record<string, Record<string, unknown>> = {};

  const scalar = ['id', 'formId', 'orgId', 'domain'] as const;
  const matches = (row: Row, where: Where) =>
    scalar.every((k) => where[k] === undefined || row[k] === where[k]) &&
    (where.verifiedAt === undefined ||
      (where.verifiedAt === null) === (row.verifiedAt === null));

  const prisma = {
    leadForm: {
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve(forms.find((f) => f.id === where.id) ?? null),
      findFirst: ({ where }: { where: { id: string; orgId: string | null } }) =>
        Promise.resolve(
          forms.find((f) => f.id === where.id && f.orgId === where.orgId) ??
            null,
        ),
      findMany: ({
        where,
        take,
      }: {
        where: { OR: { content: { equals: string } }[] };
        take: number;
      }) => {
        const ref = where.OR[0].content.equals;
        return Promise.resolve(
          forms
            .filter((f) => f.content.embed.id === ref || f.content.id === ref)
            .slice(0, take),
        );
      },
    },
    formEmbedDomain: {
      findMany: ({ where }: { where: Where }) =>
        Promise.resolve(rows.filter((r) => matches(r, where))),
      findFirst: ({ where }: { where: Where }) =>
        Promise.resolve(rows.find((r) => matches(r, where)) ?? null),
      count: ({ where }: { where: Where }) =>
        Promise.resolve(rows.filter((r) => matches(r, where)).length),
      create: ({ data }: { data: Partial<Row> }) => {
        const row: Row = {
          id: `row-${++created}`,
          verifiedHosts: [],
          verifiedAt: null,
          lastCheckedAt: null,
          createdAt: new Date(),
          ...data,
        } as Row;
        rows.push(row);
        return Promise.resolve(row);
      },
      updateMany: ({ where, data }: { where: Where; data: Partial<Row> }) => {
        const hit = rows.filter(
          (r) =>
            matches(r, where) &&
            // The verify cooldown is the only OR used here.
            (!where.OR ||
              !r.lastCheckedAt ||
              r.lastCheckedAt.getTime() < Date.now() - 10_000),
        );
        hit.forEach((r) => Object.assign(r, data));
        return Promise.resolve({ count: hit.length });
      },
      deleteMany: ({ where }: { where: Where }) => {
        const hit = rows.filter((r) => matches(r, where));
        hit.forEach((r) => rows.splice(rows.indexOf(r), 1));
        return Promise.resolve({ count: hit.length });
      },
    },
    $queryRaw: (_sql: TemplateStringsArray, formId: string) => {
      locks.push(formId);
      return Promise.resolve([]);
    },
    $transaction: (fn: (tx: unknown) => unknown) => fn(prisma),
    organisation: {
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve(orgs[where.id] ?? null),
    },
  };
  return {
    prisma: prisma as unknown as PrismaService,
    forms,
    orgs,
    locks,
    rows: () => rows,
  };
}

class TestService extends FormEmbedService {
  /** Hosts that serve a file, and whose token is in it. */
  served: Record<string, string> = {};
  failure: HostCheck = { ok: false, reason: 'not_found' };
  protected checkHost(host: string, token: string): Promise<HostCheck> {
    return Promise.resolve(
      this.served[host] === token ? { ok: true } : this.failure,
    );
  }
}

describe('FormEmbedService', () => {
  const env = { ...process.env };
  let db: ReturnType<typeof fakePrisma>;
  let service: TestService;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret';
    process.env.FRONTEND_URL = 'https://app.ipixxel.ae';
    process.env.SUBDOMAIN_BASE_DOMAIN = 'ipixxel.ae';
    delete process.env.SUBDOMAIN_MODE;
    db = fakePrisma();
    service = new TestService(db.prisma);
  });
  afterAll(() => {
    process.env = env;
  });

  const tokenOf = (id: string) => db.rows().find((r) => r.id === id)!.token;
  const secretOf = async (
    owner: string | null,
    formId: string,
    rowId: string,
  ) => (await service.file(owner, formId, rowId)).content.split('=')[1];

  async function verified(
    owner: string | null,
    formId: string,
    domain = 'abc.com',
    hosts = [domain],
  ) {
    const row = await service.add(owner, formId, domain);
    const secret = await secretOf(owner, formId, row.id);
    for (const host of hosts) service.served[host] = secret;
    return service.verify(owner, formId, row.id);
  }

  const session = (ref: string, parentOrigin?: string) =>
    service.openSession(
      ref,
      { framed: true, parentOrigin },
      'https://app.ipixxel.ae',
    );

  describe('adding and verifying a website', () => {
    it('starts unverified and never lists the secret', async () => {
      const view = await service.add(
        'org-a',
        'form-a',
        'https://www.abc.com/x',
      );
      expect(view).toMatchObject({
        domain: 'abc.com',
        verified: false,
        verifiedHosts: [],
      });
      const file = await service.file('org-a', 'form-a', view.id);
      expect(file.fileName).toBe(view.fileName);
      expect(file.content).toMatch(
        /^bigestate-site-verification=[0-9a-f]{64}$/,
      );
      const listed =
        JSON.stringify(await service.list('org-a', 'form-a')) +
        JSON.stringify(await service.listAll('org-a'));
      expect(listed).not.toContain(tokenOf(view.id));
      expect(listed).not.toContain(file.content.split('=')[1]);
      // The same file every time it's downloaded.
      expect(await service.file('org-a', 'form-a', view.id)).toEqual(file);
    });

    describe('reusing a website verified for another form', () => {
      it('verifies the new form at once, for the same addresses, with no file', async () => {
        await verified('org-a', 'form-a', 'abc.com', ['www.abc.com']);
        service.served = {}; // the file isn't needed again
        const view = await service.add('org-a', 'form-a2', 'https://abc.com/', {
          useVerified: true,
        });
        expect(view).toMatchObject({
          domain: 'abc.com',
          verified: true,
          verifiedHosts: ['www.abc.com'],
        });
        // It opens there straight away.
        await expect(
          session('form-a2', 'https://www.abc.com'),
        ).resolves.toBeDefined();
        await expect(
          session('form-a2', 'https://abc.com'),
        ).rejects.toBeInstanceOf(ForbiddenException);
      });

      it.each([
        ['not added anywhere', async () => {}],
        [
          'added but not verified',
          async () => {
            await service.add('org-a', 'form-a', 'abc.com');
          },
        ],
        [
          'verified by another organisation',
          async () => {
            await verified('org-b', 'form-b', 'abc.com');
          },
        ],
      ])('refuses a website %s, and adds nothing', async (_name, setup) => {
        await setup();
        const before = db.rows().length;
        await expect(
          service.add('org-a', 'form-a2', 'abc.com', { useVerified: true }),
        ).rejects.toThrow(/isn't verified for any of your other forms/);
        expect(db.rows()).toHaveLength(before);
        // The normal way still works afterwards.
        const view = await service.add('org-a', 'form-a2', 'abc.com');
        expect(view.verified).toBe(false);
      });

      it("never reuses the Super Admin's verification for an organisation, or the reverse", async () => {
        await verified(null, 'form-admin', 'abc.com');
        await expect(
          service.add('org-a', 'form-a', 'abc.com', { useVerified: true }),
        ).rejects.toBeInstanceOf(BadRequestException);
      });

      it('still allows only one website per form', async () => {
        await verified('org-a', 'form-a', 'abc.com');
        await service.add('org-a', 'form-a2', 'xyz.com');
        await expect(
          service.add('org-a', 'form-a2', 'abc.com', { useVerified: true }),
        ).rejects.toBeInstanceOf(ConflictException);
      });
    });

    it('allows only the hosts that served the file', async () => {
      const www = await verified('org-a', 'form-a', 'abc.com', ['www.abc.com']);
      expect(www.verified).toBe(true);
      expect(www.verifiedHosts).toEqual(['www.abc.com']);
      const { frameAncestors } = await service.framePolicy('form-a');
      expect(frameAncestors).toContain('https://www.abc.com');
      expect(frameAncestors).not.toContain('https://abc.com');
    });

    it('stays unverified, with the reason, when the file is missing', async () => {
      const row = await service.add('org-a', 'form-a', 'abc.com');
      await expect(service.verify('org-a', 'form-a', row.id)).rejects.toThrow(
        /wasn't found at https:\/\/abc\.com\/bigestate-verify-/,
      );
      expect(
        (await service.framePolicy('form-a')).frameAncestors,
      ).not.toContain('https://abc.com');
    });

    it('limits how often a website is checked', async () => {
      const row = await service.add('org-a', 'form-a', 'abc.com');
      await expect(
        service.verify('org-a', 'form-a', row.id),
      ).rejects.toBeInstanceOf(BadRequestException);
      const again = await service
        .verify('org-a', 'form-a', row.id)
        .catch((e: HttpException) => e);
      expect((again as HttpException).getStatus()).toBe(429);
    });

    it.each([
      ['at neither address', []],
      ['at only one address', ['abc.com']],
    ])(
      'never checks or changes a verified website again (file %s)',
      async (_name, stillServed) => {
        const view = await verified('org-a', 'form-a', 'abc.com', [
          'abc.com',
          'www.abc.com',
        ]);
        const secret = await secretOf('org-a', 'form-a', view.id);
        service.served = Object.fromEntries(
          stillServed.map((host) => [host, secret]),
        );
        db.rows()[0].lastCheckedAt = null;
        const checkHost = jest.spyOn(
          service as unknown as { checkHost: () => Promise<HostCheck> },
          'checkHost',
        );

        expect(await service.verify('org-a', 'form-a', view.id)).toMatchObject({
          verified: true,
          verifiedHosts: ['abc.com', 'www.abc.com'],
        });
        expect(checkHost).not.toHaveBeenCalled();
        expect(db.rows()[0].lastCheckedAt).toBeNull();
        for (const host of ['abc.com', 'www.abc.com']) {
          await expect(
            session('form-a', `https://${host}`),
          ).resolves.toBeDefined();
        }
      },
    );

    it('allows one website per form, and refuses bad domains', async () => {
      await expect(
        service.add('org-a', 'form-a', '127.0.0.1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      await service.add('org-a', 'form-a', 'abc.com');
      for (const domain of ['www.abc.com', 'xyz.com']) {
        await expect(
          service.add('org-a', 'form-a', domain),
        ).rejects.toBeInstanceOf(ConflictException);
      }
      expect(db.rows()).toHaveLength(1);
      // Locked first, so two requests at once can't both pass the check.
      expect(db.locks).toEqual(['form-a', 'form-a', 'form-a']);
    });

    it('still allows only one website after it is verified', async () => {
      await verified('org-a', 'form-a');
      await expect(
        service.add('org-a', 'form-a', 'xyz.com'),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('can delete an unverified website and add another, with a new file', async () => {
      const typo = await service.add('org-a', 'form-a', 'abcc.com');
      await service.add('org-a', 'form-a2', 'other.com');
      // Also after a failed check.
      await expect(
        service.verify('org-a', 'form-a', typo.id),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(await service.remove('org-a', 'form-a', typo.id)).toEqual({
        deleted: true,
      });
      expect(await service.list('org-a', 'form-a')).toEqual([]);
      expect(await service.list('org-a', 'form-a2')).toHaveLength(1);
      for (const action of [
        () => service.remove('org-a', 'form-a', typo.id),
        () => service.verify('org-a', 'form-a', typo.id),
      ]) {
        await expect(action()).rejects.toBeInstanceOf(NotFoundException);
      }

      expect((await verified('org-a', 'form-a')).verified).toBe(true);
      await expect(session('form-a', 'https://abc.com')).resolves.toBeDefined();
    });

    it('makes a new file when the same website is added again', async () => {
      const first = await service.add('org-a', 'form-a', 'abc.com');
      service.served['abc.com'] = await secretOf('org-a', 'form-a', first.id);
      await service.remove('org-a', 'form-a', first.id);
      const second = await service.add('org-a', 'form-a', 'abc.com');
      expect(second.fileName).not.toBe(first.fileName);
      await expect(
        service.verify('org-a', 'form-a', second.id),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("can't delete a verified website, and it keeps working", async () => {
      const view = await verified('org-a', 'form-a');
      await expect(
        service.remove('org-a', 'form-a', view.id),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(session('form-a', 'https://abc.com')).resolves.toBeDefined();
    });

    it("can't delete a website that gets verified during the delete", async () => {
      const view = await service.add('org-a', 'form-a', 'abc.com');
      const table = db.prisma.formEmbedDomain as unknown as {
        deleteMany: (args: { where: Where }) => Promise<{ count: number }>;
      };
      const deleteMany = table.deleteMany;
      jest.spyOn(table, 'deleteMany').mockImplementationOnce((args) => {
        Object.assign(db.rows()[0], {
          verifiedAt: new Date(),
          verifiedHosts: ['abc.com'],
        });
        return deleteMany(args);
      });
      await expect(
        service.remove('org-a', 'form-a', view.id),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(db.rows()).toHaveLength(1);
    });

    it("doesn't verify a website deleted during the check", async () => {
      const view = await service.add('org-a', 'form-a', 'abc.com');
      jest
        .spyOn(
          service as unknown as { checkHost: () => Promise<HostCheck> },
          'checkHost',
        )
        .mockImplementation(async () => {
          if (db.rows().length) {
            await service.remove('org-a', 'form-a', view.id);
          }
          return { ok: true };
        });
      await expect(
        service.verify('org-a', 'form-a', view.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(db.rows()).toHaveLength(0);
    });

    it('gives every form its own file, even on the same website', async () => {
      const first = await verified('org-a', 'form-a');
      const second = await service.add('org-a', 'form-a2', 'abc.com');
      expect(second.fileName).not.toBe(first.fileName);
      expect(await secretOf('org-a', 'form-a2', second.id)).not.toBe(
        await secretOf('org-a', 'form-a', first.id),
      );
      // The first form's file is on the site; that doesn't verify the second.
      await expect(
        service.verify('org-a', 'form-a2', second.id),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(
        (await service.framePolicy('form-a2')).frameAncestors,
      ).not.toContain('https://abc.com');
    });

    it('gives different files even to older rows saved with the same token', async () => {
      const first = await service.add('org-a', 'form-a', 'abc.com');
      const second = await service.add('org-a', 'form-a2', 'abc.com');
      db.rows()[1].token = db.rows()[0].token;
      const a = await service.file('org-a', 'form-a', first.id);
      const b = await service.file('org-a', 'form-a2', second.id);
      expect(b.fileName).not.toBe(a.fileName);
      expect(b.content).not.toBe(a.content);
    });

    it("lists each of the owner's forms with its website", async () => {
      await verified('org-a', 'form-a');
      await service.add('org-a', 'form-a2', 'xyz.com', { projectName: '  Saritha Serena ' });
      await service.add('org-b', 'form-b', 'other.com');
      await service.add(null, 'form-admin', 'admin.com');
      expect(await service.listAll('org-a')).toEqual([
        { formId: 'form-a', domain: 'abc.com', projectName: null, verified: true },
        { formId: 'form-a2', domain: 'xyz.com', projectName: 'Saritha Serena', verified: false },
      ]);
      expect(await service.listAll(null)).toEqual([
        { formId: 'form-admin', domain: 'admin.com', projectName: null, verified: false },
      ]);
    });
  });

  describe('organisation isolation', () => {
    it('never treats a caller without an organisation as the Super Admin', () => {
      const user = { sub: 'u', roles: ['super_admin'] };
      expect(() => orgOf({ ...user, orgId: null })).toThrow(ForbiddenException);
      expect(() => orgOf({ ...user, orgId: '' })).toThrow(ForbiddenException);
      expect(orgOf({ ...user, orgId: 'org-a' })).toBe('org-a');
    });

    it("hides another owner's forms and websites from every action", async () => {
      // Unverified, so only ownership can be what stops the delete.
      const view = await service.add('org-a', 'form-a', 'abc.com');
      for (const owner of ['org-b', null]) {
        for (const action of [
          () => service.list(owner, 'form-a'),
          () => service.add(owner, 'form-a', 'xyz.com'),
          () => service.file(owner, 'form-a', view.id),
          () => service.verify(owner, 'form-a', view.id),
          () => service.remove(owner, 'form-a', view.id),
        ]) {
          await expect(action()).rejects.toBeInstanceOf(NotFoundException);
        }
      }
      // A website id from another form can't be used through your own form.
      await expect(
        service.verify('org-b', 'form-b', view.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.file('org-a', 'form-a2', view.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      for (const [owner, formId] of [
        ['org-b', 'form-b'],
        ['org-a', 'form-a2'],
      ]) {
        await expect(
          service.remove(owner, formId, view.id),
        ).rejects.toBeInstanceOf(NotFoundException);
      }
      expect(db.rows()).toHaveLength(1);
    });

    it('needs a separate file from each organisation for the same domain', async () => {
      const a = await verified('org-a', 'form-a');
      const b = await service.add('org-b', 'form-b', 'abc.com');
      expect(b.fileName).not.toBe(a.fileName);
      // Org A's file is on the site; that doesn't verify org B.
      await expect(service.verify('org-b', 'form-b', b.id)).rejects.toThrow();
      await expect(session('form-b', 'https://abc.com')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it("ignores a website row whose owner isn't the form's owner", async () => {
      await verified('org-a', 'form-a');
      db.rows()[0].orgId = 'org-b';
      await expect(session('form-a', 'https://abc.com')).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('opening a form', () => {
    it('opens on a verified website and nowhere else', async () => {
      await verified('org-a', 'form-a');
      const { form: opened, token } = await session(
        'form-a',
        'https://abc.com',
      );
      expect(opened.id).toBe('form-a');
      expect(verifyEmbedToken(token)).toEqual({
        formId: 'form-a',
        kind: 'form',
        parent: 'https://abc.com',
      });

      for (const parent of [
        'https://xyz.com',
        'http://abc.com',
        'https://abc.com:8443',
        'https://shop.abc.com',
        'https://abc.com.evil.com',
        'null',
        'direct',
        'self',
        '',
        undefined,
      ]) {
        await expect(session('form-a', parent)).rejects.toBeInstanceOf(
          ForbiddenException,
        );
      }
    });

    it('opens on its own, on the same host, and on the owner’s own sites', async () => {
      db.orgs['org-a'] = {
        subdomain: 'skyline',
        subdomainStatus: 'active',
        customDomain: 'skyline.in',
        customDomainStatus: 'connected',
      };
      const direct = await service.openSession(
        'form-a',
        { framed: false },
        undefined,
      );
      expect(verifyEmbedToken(direct.token)?.parent).toBe('direct');
      const self = await service.openSession(
        'form-a',
        { framed: true, parentOrigin: 'http://localhost:3001' },
        'http://localhost:3001',
      );
      expect(verifyEmbedToken(self.token)?.parent).toBe('self');
      for (const origin of [
        'https://skyline.ipixxel.ae',
        'https://skyline.in',
      ]) {
        await expect(session('form-a', origin)).resolves.toBeDefined();
        // Org B's form doesn't open on org A's sites.
        await expect(session('form-b', origin)).rejects.toThrow(
          ForbiddenException,
        );
      }
    });

    it('leaves out sites that are not active or could break the header', async () => {
      db.orgs['org-a'] = {
        subdomain: 'skyline',
        subdomainStatus: 'pending',
        customDomain: 'x.com; frame-ancestors *',
        customDomainStatus: 'connected',
      };
      const { frameAncestors } = await service.framePolicy('form-a');
      expect(frameAncestors).not.toContain('https://skyline.ipixxel.ae');
      expect(frameAncestors.join(' ')).not.toMatch(/[;*]/);
    });

    it('never opens an old id on an outside website, even a verified one', async () => {
      await verified('org-a', 'form-a');
      await expect(session('emb-a', 'https://abc.com')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect((await service.framePolicy('emb-a')).frameAncestors).not.toContain(
        'https://abc.com',
      );
      await expect(
        service.openSession('emb-a', { framed: false }, undefined),
      ).resolves.toBeDefined();
    });

    it('opens a Super Admin form on any website, without verifying one', async () => {
      for (const ref of ['form-admin', 'emb-admin']) {
        expect(await service.framePolicy(ref)).toMatchObject({
          anyOrigin: true,
        });
        const { token } = await session(ref, 'https://anysite.com');
        expect(verifyEmbedToken(token)?.parent).toBe('https://anysite.com');
        for (const parent of ['null', 'javascript:x', '', undefined]) {
          await expect(session(ref, parent)).rejects.toBeInstanceOf(
            ForbiddenException,
          );
        }
      }
    });

    it('never opens an organisation form on an unverified website', async () => {
      for (const ref of ['form-a', 'emb-a', 'form-b']) {
        expect(await service.framePolicy(ref)).not.toHaveProperty('anyOrigin');
        await expect(
          session(ref, 'https://anysite.com'),
        ).rejects.toBeInstanceOf(ForbiddenException);
      }
    });

    it('refuses an old id shared by several organisations', async () => {
      await expect(
        service.openSession('emb-site-visit', { framed: false }, undefined),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(await service.framePolicy('emb-site-visit')).toEqual({
        frameAncestors: [],
      });
      await expect(
        service.openSession('nope', { framed: false }, undefined),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("can't be hijacked by copying a form's id into another form's JSON", async () => {
      await verified('org-a', 'form-a');
      db.forms.find((f) => f.id === 'form-b')!.content = {
        id: 'form-a',
        embed: { id: 'form-a' },
      };
      const opened = await session('form-a', 'https://abc.com');
      expect(opened.form.orgId).toBe('org-a');
    });
  });

  describe('submitting a lead', () => {
    const authorize = (ref: string, token?: string) =>
      authorizeEmbedSubmission(db.prisma, `embed_${ref}`, token);

    it('resolves the owner and the verified website', async () => {
      await verified('org-a', 'form-a');
      const { token } = await session('form-a', 'https://abc.com');
      expect(await authorize('form-a', token)).toMatchObject({
        form: { id: 'form-a', orgId: 'org-a' },
        placement: 'external',
        host: 'abc.com',
      });
    });

    it('accepts a Super Admin form from any website, as external', async () => {
      const { token } = await session('form-admin', 'https://anysite.com');
      expect(await authorize('form-admin', token)).toMatchObject({
        form: { id: 'form-admin', orgId: null },
        placement: 'external',
        host: 'anysite.com',
      });
      // An organisation form's token can't be made for an unverified site.
      const forged = signEmbedToken({
        formId: 'form-a',
        kind: 'form',
        parent: 'https://anysite.com',
      });
      await expect(authorize('form-a', forged)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('marks our own pages and direct links as internal', async () => {
      const { token } = await service.openSession(
        'form-a',
        { framed: false },
        undefined,
      );
      expect(await authorize('form-a', token)).toMatchObject({
        placement: 'internal',
        host: null,
      });
    });

    it('stops as soon as the website is no longer verified', async () => {
      await verified('org-a', 'form-a');
      const { token } = await session('form-a', 'https://abc.com');
      db.rows()[0].verifiedAt = null;
      await expect(authorize('form-a', token)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(session('form-a', 'https://abc.com')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('refuses missing, altered, expired and wrong-form tokens', async () => {
      const claims = {
        formId: 'form-a',
        kind: 'form',
        parent: 'direct',
      } as const;
      const good = signEmbedToken(claims);
      await expect(authorize('form-a', good)).resolves.toBeDefined();

      const [payload, signature] = good.split('.');
      const forged = Buffer.from(
        Buffer.from(payload, 'base64url')
          .toString()
          .replace('form-a', 'form-b'),
      ).toString('base64url');
      const expired = signEmbedToken(
        claims,
        Date.now() - (EMBED_TOKEN_TTL_SECONDS + 5) * 1000,
      );
      for (const bad of [
        undefined,
        '',
        'x.y',
        payload,
        `${payload}.`,
        `${payload}.${signature}.x`,
        `${forged}.${signature}`,
        expired,
      ]) {
        await expect(authorize('form-a', bad)).rejects.toBeInstanceOf(
          ForbiddenException,
        );
      }
      await expect(authorize('form-b', good)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(authorize('unknown', good)).rejects.toThrow(
        ForbiddenException,
      );
      // Same form, but the token was issued for its server-made id.
      await expect(authorize('emb-a', good)).rejects.toThrow(
        ForbiddenException,
      );

      process.env.JWT_SECRET = 'another-secret';
      await expect(authorize('form-a', good)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('fails closed without a signing secret', async () => {
      const token = signEmbedToken({
        formId: 'form-a',
        kind: 'form',
        parent: 'direct',
      });
      delete process.env.JWT_SECRET;
      await expect(authorize('form-a', token)).rejects.toThrow('JWT_SECRET');
      await expect(
        service.openSession('form-a', { framed: false }, undefined),
      ).rejects.toThrow('JWT_SECRET');
    });
  });
});
