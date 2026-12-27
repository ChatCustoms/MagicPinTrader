// Input bounds on pin create, pin edit, the pin list and sign-up: oversized
// or malformed input is refused with a 400 (never stored, never a 500), and
// unknown franchise, character or tag ids are refused before any write.
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as listPins, POST as createPin } from '@/app/api/pins/route';
import { PATCH as editPin } from '@/app/api/pins/[id]/route';
import { prisma } from '@/lib/prisma';
import { registerSchema } from '@/lib/validations';
import { makePin, makeUser, params, request, signInAs } from './helpers';

const label = () => `Label ${Math.random().toString(36).slice(2)}`;
const create = (body: Record<string, unknown>) =>
  createPin(request('/api/pins', { method: 'POST', body: { catalogOnly: true, confirmNotDuplicate: true, ...body } }));
const edit = (pinId: string, body: Record<string, unknown>) =>
  editPin(request('/x', { method: 'PATCH', body }), params(pinId));
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;
const rawPost = (url: string, body: string) =>
  new NextRequest(new URL(url, 'http://localhost'), { method: 'POST', body, headers: { 'content-type': 'application/json' } });

describe('creating a pin', async () => {
  const user = await makeUser();
  const character = await prisma.character.create({ data: { name: label() } });
  const tag = await prisma.tag.create({ data: { name: label() } });
  const franchise = await prisma.franchise.create({ data: { name: label() } });
  const pinsBy = () => prisma.pin.count({ where: { createdById: user.id } });

  it('refuses text over its limit, saying which field', async () => {
    signInAs(user);
    const before = await pinsBy();
    for (const [body, message] of [
      [{ title: 'x'.repeat(201) }, 'Keep the title under 200 characters'],
      [{ title: 'Ok', description: 'x'.repeat(5001) }, 'Keep the description under 5000 characters'],
      [{ title: 'Ok', manufacturer: 'x'.repeat(201) }, 'Keep the manufacturer under 200 characters'],
      [{ title: 'Ok', upcSku: 'x'.repeat(101) }, 'Keep the UPC/SKU under 100 characters'],
      [{ title: 'Ok', editionSize: 2_000_000_000 }, undefined],
    ] as const) {
      const res = await create(body);
      expect(res.status).toBe(400);
      if (message) expect(await errorOf(res)).toBe(message);
    }
    expect(await pinsBy()).toBe(before);
  });

  it('accepts text at its limit, trimmed', async () => {
    signInAs(user);
    const title = 't'.repeat(200);
    const res = await create({ title: `  ${title}  `, description: 'd'.repeat(5000) });
    expect(res.status).toBe(201);
    const { id } = (await res.json()).pin;
    expect((await prisma.pin.findUniqueOrThrow({ where: { id } })).title).toBe(title);
  });

  it('refuses a title that is only spaces', async () => {
    signInAs(user);
    expect((await create({ title: '   ' })).status).toBe(400);
  });

  it('refuses unknown franchise, character and tag ids with a 400, creating nothing', async () => {
    signInAs(user);
    const before = await pinsBy();
    for (const [body, message] of [
      [{ franchiseId: 'no-such-franchise' }, 'That franchise was not found'],
      [{ characterIds: [character.id, 'no-such-character'] }, 'One or more characters were not found'],
      [{ tagIds: ['no-such-tag'] }, 'One or more tags were not found'],
    ] as const) {
      const res = await create({ title: 'Unknown ids', ...body });
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toBe(message);
    }
    expect(await pinsBy()).toBe(before);
  });

  it('links known ids, each once even if sent twice', async () => {
    signInAs(user);
    const res = await create({
      title: 'Known ids',
      franchiseId: franchise.id,
      characterIds: [character.id, character.id],
      tagIds: [tag.id, tag.id],
    });
    expect(res.status).toBe(201);
    const { id } = (await res.json()).pin;
    expect(await prisma.pinOnCharacter.count({ where: { pinId: id } })).toBe(1);
    expect(await prisma.pinOnTag.count({ where: { pinId: id } })).toBe(1);
    expect((await prisma.pin.findUniqueOrThrow({ where: { id } })).franchiseId).toBe(franchise.id);
  });

  it('caps the id lists', async () => {
    signInAs(user);
    const res = await create({ title: 'Too many', tagIds: Array.from({ length: 51 }, (_, i) => `t${i}`) });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe('At most 50 tags');
  });

  it('answers malformed JSON with a 400', async () => {
    signInAs(user);
    expect((await createPin(rawPost('/api/pins', '{"title":'))).status).toBe(400);
  });
});

describe('editing a pin', async () => {
  const user = await makeUser();
  const tag = await prisma.tag.create({ data: { name: label() } });

  it('refuses unknown ids and oversized text, changing nothing', async () => {
    const pin = await makePin(user.id, 'PENDING');
    await prisma.pinOnTag.create({ data: { pinId: pin.id, tagId: tag.id } });
    signInAs(user);

    const unknown = await edit(pin.id, { tagIds: ['no-such-tag'] });
    expect(unknown.status).toBe(400);
    expect(await errorOf(unknown)).toBe('One or more tags were not found');
    expect(await prisma.pinOnTag.count({ where: { pinId: pin.id, tagId: tag.id } })).toBe(1);

    const long = await edit(pin.id, { title: 'x'.repeat(201) });
    expect(long.status).toBe(400);
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } })).title).toBe(pin.title);
  });

  it('still saves ordinary edits, with repeated ids kept once', async () => {
    const pin = await makePin(user.id, 'PENDING');
    signInAs(user);
    const res = await edit(pin.id, { title: '  Renamed  ', tagIds: [tag.id, tag.id] });
    expect(res.status).toBe(200);
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } })).title).toBe('Renamed');
    expect(await prisma.pinOnTag.count({ where: { pinId: pin.id } })).toBe(1);
  });
});

describe('listing pins', async () => {
  const user = await makeUser();

  it('answers bad filters with a 400 instead of a 500', async () => {
    signInAs(user);
    for (const query of ['limit=500', 'page=0', 'releaseYear=abc', `search=${'x'.repeat(101)}`, 'sortBy=password']) {
      expect((await listPins(request(`/api/pins?${query}`))).status).toBe(400);
    }
    expect((await listPins(request('/api/pins?limit=20&search=pin'))).status).toBe(200);
  });
});

describe('sign-up input', () => {
  const ok = { name: 'Pat', email: 'pat@example.test', password: 'long enough' };

  it('trims the name and refuses oversized fields', () => {
    expect(registerSchema.parse({ ...ok, name: '  Pat  ' }).name).toBe('Pat');
    expect(registerSchema.safeParse({ ...ok, name: '   ' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, name: 'n'.repeat(101) }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, password: 'p'.repeat(201) }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, password: 'p'.repeat(200) }).success).toBe(true);
  });
});
