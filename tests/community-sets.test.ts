// The public set pages' data: published sets and public pins only, and no
// private fields
import { describe, expect, it } from 'vitest';
import { getCommunitySet, listCommunitySets, parseCommunityFilters, relatedCommunitySets } from '@/lib/community-sets';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeSet, makeUser } from './helpers';

const tag = () => Math.random().toString(36).slice(2, 10);
const list = (q: Record<string, string>) => listCommunitySets(parseCommunityFilters(q));

describe('public set data', async () => {
  const curator = await makeUser();
  const contributor = await makeUser();
  const collector = await makeUser();
  const word = `Zq${tag()}`; // a search word only these test pins have
  const [a, b, noPhoto] = await Promise.all([makePin(curator.id), makePin(curator.id), makePin(curator.id)]);
  await prisma.pin.update({ where: { id: b.id }, data: { title: `${word} Stitch` } });
  await prisma.photo.createMany({ data: [{ pinId: a.id, url: 'https://res.cloudinary.com/x/a.jpg' }, { pinId: b.id, url: 'https://res.cloudinary.com/x/b.jpg' }] });
  const pending = await makePin(contributor.id, 'PENDING');
  const merged = await prisma.pin.create({ data: { title: `${word} merged`, status: 'APPROVED', createdById: curator.id, duplicateOfId: a.id } });

  const set = await makeSet({ name: `Public ${tag()}`, createdById: contributor.id, pinIds: [noPhoto.id, b.id, pending.id, merged.id, a.id] });
  await prisma.set.update({ where: { id: set.id }, data: { year: 2026, category: 'HOLIDAY', notes: 'Six resorts', moderationNotes: 'secret', moderatedAt: new Date() } });
  const hidden = await Promise.all(
    (['PENDING', 'NEEDS_REVISION', 'REJECTED', 'ARCHIVED'] as const).map((status) => makeSet({ status, createdById: contributor.id, name: `${word} ${status}`, pinIds: [a.id] }))
  );
  await give(collector.id, a.id);

  it('lists only published sets', async () => {
    const { sets } = await list({ q: word });
    expect(sets.map((s) => s.id)).toEqual([set.id]); // found through its pin's name
    for (const h of hidden) expect(await getCommunitySet(h.id)).toBeNull();
  });

  it('shows only approved, unmerged pins, in set order, and counts only those', async () => {
    const detail = (await getCommunitySet(set.id))!;
    expect(detail.pins.map((p) => p.id)).toEqual([noPhoto.id, b.id, a.id]);
    expect(detail.pinCount).toBe(3);
    expect((await list({ q: word })).sets[0].pinCount).toBe(3);
  });

  it('exposes only public fields', async () => {
    const detail = (await getCommunitySet(set.id))!;
    expect(Object.keys(detail).sort()).toEqual(
      ['category', 'collectors', 'contributor', 'coverUrl', 'description', 'id', 'name', 'pinCount', 'pins', 'publishedAt', 'year'].sort()
    );
    expect(Object.keys(detail.pins[0]).sort()).toEqual(['editionSize', 'id', 'isLimitedEdition', 'photoUrl', 'releaseYear', 'title'].sort());
    expect(detail.contributor).toBe(contributor.name);
    const text = JSON.stringify([detail, await list({ q: word })]);
    for (const secret of ['secret', contributor.email, contributor.id, curator.id, collector.id]) expect(text).not.toContain(secret);
  });

  it('uses the chosen cover, or else the first pin with a photo', async () => {
    expect((await getCommunitySet(set.id))!.coverUrl).toBe('https://res.cloudinary.com/x/b.jpg');
    await prisma.set.update({ where: { id: set.id }, data: { coverPinId: a.id } });
    expect((await getCommunitySet(set.id))!.coverUrl).toBe('https://res.cloudinary.com/x/a.jpg');
    await prisma.set.update({ where: { id: set.id }, data: { coverPinId: pending.id } }); // not public: ignored
    expect((await getCommunitySet(set.id))!.coverUrl).toBe('https://res.cloudinary.com/x/b.jpg');
  });

  it('filters by category and year and offers only options that exist', async () => {
    expect((await list({ q: word, category: 'HOLIDAY', year: '2026' })).sets.map((s) => s.id)).toEqual([set.id]);
    expect((await list({ q: word, category: 'MYSTERY' })).sets).toEqual([]);
    expect((await list({ q: word, year: '2019' })).sets).toEqual([]);
    const all = await list({});
    expect(all.categories).toContain('HOLIDAY');
    expect(all.years).toContain(2026);
  });

  it('ignores bad query values', () => {
    expect(parseCommunityFilters({ category: 'NOPE', year: 'x', sort: 'drop table', page: '-3', q: ['a', 'b'] })).toEqual({
      q: 'a', category: null, year: null, size: null, sort: 'recent', page: 1,
    });
    expect(parseCommunityFilters({ size: 'huge' }).size).toBeNull();
    expect(parseCommunityFilters({ size: 'large', sort: 'popular' })).toMatchObject({ size: 'large', sort: 'popular' });
  });
});

describe('collectors and set size', async () => {
  const curator = await makeUser();
  const word = `Zc${tag()}`; // in these sets' names only
  const pins = await Promise.all(Array.from({ length: 12 }, () => makePin(curator.id)));
  const waiting = await Promise.all(Array.from({ length: 3 }, () => makePin(curator.id, 'PENDING')));
  const ids = (n: number) => pins.slice(0, n).map((p) => p.id);
  // 10 public pins plus 3 waiting: counts as 10, so "up to 10"
  const ten = await makeSet({ name: `${word} ten`, pinIds: [...ids(10), ...waiting.map((p) => p.id)] });
  const eleven = await makeSet({ name: `${word} eleven`, pinIds: ids(11) });
  const two = await makeSet({ name: `${word} two`, pinIds: ids(2) });
  const unpublished = await makeSet({ name: `${word} pending`, status: 'PENDING', pinIds: ids(2) });
  const fans = await Promise.all([makeUser(), makeUser(), makeUser()]);
  await prisma.userSet.createMany({
    data: [...fans.map((u) => ({ userId: u.id, setId: eleven.id })), { userId: fans[0].id, setId: two.id }, { userId: fans[1].id, setId: unpublished.id }],
  });
  const names = async (q: Record<string, string>) => (await list({ q: word, ...q })).sets.map((s) => s.name.replace(`${word} `, ''));

  it('counts collectors as a number only', async () => {
    const detail = (await getCommunitySet(eleven.id))!;
    expect(detail.collectors).toBe(3);
    expect((await getCommunitySet(ten.id))!.collectors).toBe(0);
    const text = JSON.stringify([detail, await list({ q: word })]);
    for (const u of fans) {
      expect(text).not.toContain(u.id);
      expect(text).not.toContain(u.name);
    }
  });

  it('sorts by most collectors', async () => {
    expect(await names({ sort: 'popular' })).toEqual(['eleven', 'two', 'ten']);
  });

  it('filters by the number of public pins', async () => {
    expect((await names({ size: 'small', sort: 'name' })).sort()).toEqual(['ten', 'two']);
    expect(await names({ size: 'medium' })).toEqual(['eleven']);
    expect(await names({ size: 'large' })).toEqual([]);
    expect((await list({ q: word, size: 'small' })).total).toBe(2);
  });
});

describe('other sets with the same pins', async () => {
  const curator = await makeUser();
  const pins = await Promise.all(Array.from({ length: 4 }, () => makePin(curator.id)));
  const ids = pins.map((p) => p.id);
  const main = await makeSet({ name: `Main ${tag()}`, pinIds: ids });
  const most = await makeSet({ name: `Most ${tag()}`, pinIds: ids.slice(0, 3) });
  const one = await makeSet({ name: `One ${tag()}`, pinIds: [ids[3]] });
  const hidden = await Promise.all(
    (['PENDING', 'NEEDS_REVISION', 'REJECTED', 'ARCHIVED'] as const).map((status) => makeSet({ status, name: `Hidden ${tag()}`, pinIds: ids }))
  );

  it('lists published sets only, most shared pins first, never the set itself', async () => {
    const related = await relatedCommunitySets(main.id, ids);
    expect(related.map((r) => [r.id, r.sharedPins])).toEqual([[most.id, 3], [one.id, 1]]);
    for (const h of hidden) expect(related.map((r) => r.id)).not.toContain(h.id);
    expect(Object.keys(related[0]).sort()).toEqual(
      ['category', 'collectors', 'contributor', 'coverUrl', 'description', 'id', 'name', 'pinCount', 'sharedPins', 'year'].sort()
    );
  });

  it('returns nothing for a set with no pins', async () => {
    expect(await relatedCommunitySets(main.id, [])).toEqual([]);
  });
});
