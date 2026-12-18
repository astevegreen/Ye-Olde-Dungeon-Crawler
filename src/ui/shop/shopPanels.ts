import {
  COIN_NAMES,
  COIN_VALUES,
  type CoinDenomination,
  type GameEngine,
  type Item,
  type MonsterDefinition,
  type NPC,
  type TempleBlessingDefinition,
  BankService,
  LoreService,
  SageService,
  TempleService,
  TrainerService,
  findRuneOfReturn,
  formatCurrency,
  getPlayerCoinItems,
  getPlayerCurrencyBreakdown,
  resolveManaTerms,
} from '../../engine';
import { resolveBranding } from '../branding';
import { escapeHtml, keyChip } from '../html';
import { itemToneClass } from '../inventory/itemTone';
import { purseFill } from '../purseFill';
import { stackLabel } from '../stackLabel';
import { restatChoiceFor, restatPickerHtml, restatVerdict, type RestatChoice } from '../restatPicker';

/**
 * What the shop dialog shows for each town service, as data and HTML. The dialog
 * (shopDialog.ts) owns state, keys and the engine calls; these functions only read.
 */

/** Everything a button in the shop can do. */
export type ShopAction =
  | 'trade'
  | 'tab-buy'
  | 'tab-sell'
  | 'cleanse'
  | 'heal'
  | 'identify'
  | 'advise'
  | 'bestiary'
  | 'compact'
  | 'stash'
  | 'take'
  | 'revive'
  | 'teach'
  | 'rune-ranks'
  | 'pact'
  | 'sell-junk'
  | 'tab-forge'
  | 'masterwork'
  | 'offer'
  | 'bless'
  | 'study'
  | 'rumor'
  | 'restat'
  | 'view'
  | 'leave';

/** One service a townsperson offers: its button, its key, and what it costs. */
export interface ServiceOffer {
  act: ShopAction;
  /** The letter that runs it (shown as a key chip, matched case-insensitively). */
  key: string;
  label: string;
  detail: string;
  /** Base price in copper: 0 is free; absent means it isn't something you pay for. */
  priceCp?: number;
  disabled?: boolean;
  /** What the action applies to, e.g. a pact's id. */
  arg?: string;
}

/** A town service's panel: a few facts, then its offers. */
export interface ServicePanel {
  heading: string;
  /** Pre-escaped HTML shown above the offers. */
  facts?: string;
  offers: ServiceOffer[];
  /** Pre-escaped rows the hero picks from with the arrow keys or a click; the sage's
   *  identify acts on the picked one. */
  choices?: string[];
  /** The picked row, kept within `choices`. */
  selected?: number;
  /** Lists the panel switches between (the sage's, tracker 4.1), shown as tabs; `view` is the open one. */
  views?: Array<{ id: string; label: string; count?: number }>;
  view?: string;
}

const DENOMINATIONS: CoinDenomination[] = ['gold', 'silver', 'copper'];

/** The dialog title: the shop's or service's name where the pack gives one. */
export function serviceTitle(engine: GameEngine, npc: NPC, shopName?: string): string {
  if (shopName) return shopName;
  const services = engine.manifest?.town?.services;
  if (npc.role === 'priest' && services?.templeName) return services.templeName;
  if (npc.role === 'banker' && services?.bankName) return services.bankName;
  return npc.name;
}

/** What the sage can identify, in the order the panel lists it: the pack, the belt, then
 *  what the hero wears. */
export function identifiableItems(engine: GameEngine): Item[] {
  const inventory = engine.player.inventory;
  return [
    ...inventory.primaryPack.getItems(),
    ...(inventory.belt?.getItems() ?? []),
    ...inventory.paperdoll.getAllEquipped().map((e) => e.item),
  ].filter((i) => !i.identified && i.canBeIdentified());
}

/** The blessing the temple would grant next, if the hero's piety has reached one. */
export function nextBlessing(engine: GameEngine): TempleBlessingDefinition | undefined {
  return TempleService.availableBlessings(engine)[0];
}

/** The temple's list to choose from: what can be offered, then, while a hallowing is next,
 *  the plain gear it could take. */
export function templeChoices(engine: GameEngine): Item[] {
  const next = nextBlessing(engine);
  return [...TempleService.offerableItems(engine), ...(next?.effect.type === 'hallowItem' ? TempleService.hallowableItems(engine, next.id) : [])];
}

function templePanel(engine: GameEngine, selected: number): ServicePanel {
  const mana = resolveManaTerms(engine.manifest).name;
  const services = engine.manifest.town?.services;
  const offerable = TempleService.offerableItems(engine);
  const choices = templeChoices(engine);
  const index = Math.max(0, Math.min(selected, choices.length - 1));
  const chosen = choices[index];
  const next = nextBlessing(engine);
  const blessings = services?.templeBlessings ?? [];
  const heal = TempleService.quote('heal', engine.player, engine);

  const pietyNote = blessings.length
    ? `<div class="ui-note">Piety <b class="ui-num">${TempleService.piety(engine)}</b>. Blessings at ${blessings.map((b) => `${b.minPiety} (${escapeHtml(b.name)})`).join(', ')}.</div>`
    : '';
  const offerings = services?.templeOfferings;
  const offeringNote = offerings
    ? `<div class="ui-note">${escapeHtml(offerings.note ?? 'The priests take cursed things from your pack as offerings, for piety, once you know them for what they are.')}</div>`
    : '';
  const offers: ServiceOffer[] = [
    {
      act: 'cleanse',
      key: 'C',
      label: 'Cleanse curses',
      detail: 'Breaks every curse on the gear you wear. The freed items go to your pack.',
      priceCp: TempleService.quote('cleanse', engine.player, engine).costCp,
    },
    {
      act: 'heal',
      key: 'H',
      label: 'Heal and restore',
      detail: heal.refusal ?? `Cures poison, paralysis and slowness, and restores all your health and ${mana}.`,
      priceCp: heal.refusal ? undefined : heal.costCp,
      disabled: heal.refusal !== undefined,
    },
  ];
  if (offerings) {
    offers.push({
      act: 'offer',
      key: 'O',
      label: offerings.label ?? 'Offer the chosen item',
      detail: offerings.detail ?? 'Gives a cursed thing from your pack to the fire. No coin; the gods remember.',
      priceCp: 0,
      disabled: !chosen || !offerable.includes(chosen),
    });
  }
  if (next) {
    const hallow = next.effect.type === 'hallowItem';
    const target = hallow && chosen && !offerable.includes(chosen) ? ` on ${stackLabel(chosen)}` : '';
    offers.push({
      act: 'bless',
      key: 'R',
      label: `Receive ${next.name}${target}`,
      detail: next.description,
      priceCp: 0,
      disabled: hallow && (!chosen || offerable.includes(chosen)),
    });
  }
  return {
    heading: 'Services',
    facts: `<div class="ui-note">These are your prices: your standing with the temple raises or lowers them.</div>${pietyNote}${offeringNote}`,
    choices: choices.map(
      (i) =>
        `<span class="bs-name${itemToneClass(i)}">${escapeHtml(stackLabel(i))}</span><span class="ui-faint">${offerable.includes(i) ? 'offering' : 'to hallow'}</span>`
    ),
    selected: index,
    offers,
  };
}

/** The sage's lists (tracker 4.1): unidentified items, creatures to study, rumors to buy, grimoires to rearrange. */
export type SageView = 'items' | 'study' | 'rumors' | 'grimoires';

/** The lists this sage keeps: lore and grimoires only where the pack sells them. */
export function sageViews(engine: GameEngine): SageView[] {
  const views: SageView[] = LoreService.offered(engine) ? ['items', 'study', 'rumors'] : ['items'];
  return SageService.restatOffered(engine) ? [...views, 'grimoires'] : views;
}

/** The restat the sage's Grimoires list shows: the hero's own choice, else the first open grimoire as it stands. */
export function sageRestatChoice(engine: GameEngine, choice: RestatChoice | undefined): RestatChoice {
  const first = engine.player.grimoireState?.opened[0];
  return choice ?? (first ? restatChoiceFor(engine.player, first) : { stats: {} });
}

/** The creatures a lore list holds, in the order it shows them. */
export function sageCreatures(engine: GameEngine, view: SageView): MonsterDefinition[] {
  if (view === 'study') return LoreService.studyCandidates(engine);
  if (view === 'rumors') return LoreService.rumorCandidates(engine);
  return [];
}

const RANK_WORD = ['', 'Seen', 'Slain'];

function sagePanel(engine: GameEngine, selected: number, view: string, restat?: RestatChoice): ServicePanel {
  const views = sageViews(engine);
  const shown = (views as string[]).includes(view) ? (view as SageView) : 'items';
  const unknown = identifiableItems(engine);
  const creatures = sageCreatures(engine, shown);
  const worn = new Set(engine.player.inventory.paperdoll.getAllEquipped().map((e) => e.item));
  const price = (cp: number) => `<span class="ui-num">${escapeHtml(formatCurrency(cp))}</span>`;
  let facts: string;
  let choices: string[];
  const restatChoice = sageRestatChoice(engine, restat);
  const verdict = shown === 'grimoires' ? restatVerdict(engine.player, restatChoice) : undefined;
  if (verdict) {
    facts = `<div class="ui-note">Choose afresh the stats one grimoire's slots grow by. The price rises with the deepest floor you have reached.</div>${restatPickerHtml(engine.player, restatChoice)}<div class="ui-note">${verdict.text}</div>`;
    choices = [];
  } else if (shown === 'study') {
    facts = creatures.length
      ? '<div class="ui-note">Creatures you know, nearest first. Study one to learn it a rank further without a kill.</div>'
      : '<div class="ui-note">Nothing to study: meet a creature first, or its page is already complete.</div>';
    choices = creatures.map(
      (m) =>
        `<span class="bs-name">${escapeHtml(m.name)}</span><span class="ui-faint">${RANK_WORD[engine.compendium.getTier(m.id)]} · ${price(LoreService.studyPrice(engine, m))}</span>`
    );
  } else if (shown === 'rumors') {
    facts = creatures.length
      ? '<div class="ui-note">Creatures you have never met, by the floor they haunt. A rumor names one and enters it in your bestiary.</div>'
      : '<div class="ui-note">You have met every creature there is.</div>';
    choices = creatures.map(
      (m) => `<span class="bs-name">A creature of floor <span class="ui-num">${m.minFloor ?? 1}</span></span><span class="ui-faint">${price(LoreService.rumorPrice(engine, m))}</span>`
    );
  } else {
    facts =
      unknown.length === 0
        ? '<div class="ui-note">You carry nothing unidentified.</div>'
        : `<div class="ui-note">Unidentified items you carry: <b class="ui-num">${unknown.length}</b>. Choose one to identify.</div>`;
    choices = unknown.map(
      (i) => `<span class="bs-name">${escapeHtml(stackLabel(i))}</span><span class="ui-faint">${worn.has(i) ? 'worn' : escapeHtml(i.category)}</span>`
    );
  }
  const index = Math.max(0, Math.min(selected, choices.length - 1));
  const chosen = creatures[index];
  const offers: ServiceOffer[] = [];
  if (shown === 'items') {
    offers.push({
      act: 'identify',
      key: 'I',
      label: 'Identify the chosen item',
      detail: 'Reveals what the item you chose above truly is.',
      priceCp: SageService.IDENTIFY_FEE_CP,
      disabled: unknown.length === 0,
    });
  } else if (verdict) {
    offers.push({
      act: 'restat',
      key: 'G',
      label: 'Rearrange the grimoire',
      detail: 'Its slots grow by the stats you chose above, from now on.',
      priceCp: SageService.restatPrice(engine),
      disabled: !verdict.ok,
    });
  } else if (shown === 'study') {
    offers.push({
      act: 'study',
      key: 'S',
      label: chosen ? `Study the ${chosen.name}` : 'Study a creature',
      detail: 'One rank further: its weaknesses, then its complete page.',
      priceCp: chosen ? LoreService.studyPrice(engine, chosen) : undefined,
      disabled: !chosen,
    });
  } else {
    offers.push({
      act: 'rumor',
      key: 'R',
      label: chosen ? `Buy the rumor of floor ${chosen.minFloor ?? 1}` : 'Buy a rumor',
      detail: 'Names the creature and enters it in your bestiary, as if you had seen it.',
      priceCp: chosen ? LoreService.rumorPrice(engine, chosen) : undefined,
      disabled: !chosen,
    });
  }
  offers.push(
    {
      act: 'advise',
      key: 'A',
      label: 'Ask for advice',
      detail: 'A review of your load, your curses and the dangers below. The full report goes to the log.',
      priceCp: 0,
    },
    {
      act: 'bestiary',
      key: 'B',
      label: 'Open the bestiary',
      detail: 'The creatures you have met and what you know of them.',
    }
  );
  const labels: Record<SageView, string> = { items: 'Items', study: 'Study', rumors: 'Rumors', grimoires: 'Grimoires' };
  const counts: Record<SageView, number> = {
    items: unknown.length,
    study: shown === 'study' ? creatures.length : sageCreatures(engine, 'study').length,
    rumors: shown === 'rumors' ? creatures.length : sageCreatures(engine, 'rumors').length,
    grimoires: engine.player.grimoireState?.opened.length ?? 0,
  };
  return {
    heading: 'Services',
    views: views.length > 1 ? views.map((v) => ({ id: v, label: labels[v], count: counts[v] })) : undefined,
    view: shown,
    facts,
    choices,
    selected: index,
    offers,
  };
}

/** The banker's lists: the coin exchange, what the hero may leave, and what the bank keeps. */
export type BankView = 'coins' | 'stash' | 'take';
const BANK_VIEWS: BankView[] = ['coins', 'stash', 'take'];

function bankerPanel(engine: GameEngine, selected: number, view: string): ServicePanel {
  const shown: BankView = (BANK_VIEWS as string[]).includes(view) ? (view as BankView) : 'coins';
  const stashable = BankService.stashableItems(engine);
  const stashed = BankService.stashedItems(engine);
  const views = [
    { id: 'coins', label: 'Coins', count: getPlayerCoinItems(engine.player).length },
    { id: 'stash', label: 'Deposit', count: stashable.length },
    { id: 'take', label: 'Kept', count: stashed.length },
  ];
  if (shown !== 'coins') {
    const list = shown === 'stash' ? stashable : stashed;
    const choices = list.map(
      (i) => `<span class="bs-name">${escapeHtml(stackLabel(i))}</span><span class="ui-faint">${escapeHtml(i.category)}</span>`
    );
    const full = stashed.length >= BankService.STASH_CAPACITY;
    const kept = `The bank keeps your things while you delve: <b class="ui-num">${stashed.length}</b> of <span class="ui-num">${BankService.STASH_CAPACITY}</span>.`;
    const facts =
      shown === 'stash'
        ? `<div class="ui-note">${kept} ${list.length === 0 ? 'Your pack holds nothing to deposit.' : 'Choose something from your pack to deposit.'}</div>`
        : `<div class="ui-note">${kept} ${list.length === 0 ? '' : 'Choose something to take back.'}</div>`;
    const offer: ServiceOffer =
      shown === 'stash'
        ? { act: 'stash', key: 'D', label: 'Deposit the chosen item', detail: 'The bank keeps it safe in town, free.', priceCp: 0, disabled: list.length === 0 || full }
        : { act: 'take', key: 'T', label: 'Take the chosen item back', detail: 'Back into your pack, if it has room.', priceCp: 0, disabled: list.length === 0 };
    return {
      heading: 'Your coins and keeping',
      views,
      view: shown,
      facts,
      choices,
      selected: Math.max(0, Math.min(selected, choices.length - 1)),
      offers: [offer],
    };
  }
  const coins = getPlayerCurrencyBreakdown(engine.player);
  const fill = purseFill(engine.player);
  const held = getPlayerCoinItems(engine.player);
  const rows = DENOMINATIONS.filter((d) => coins[d] > 0)
    .map((d) => `<dt>${escapeHtml(COIN_NAMES[d].plural)}</dt><dd class="ui-num">${coins[d]}</dd>`)
    .join('');
  const room = fill ? `<dt>In your purse</dt><dd class="ui-num">${fill.held} of ${fill.capacity}</dd>` : '';
  const spilled = fill && fill.loose > 0 ? `<dt>Loose in your pack</dt><dd class="ui-num">${fill.loose}</dd>` : '';
  const rate = DENOMINATIONS.filter((d) => d !== 'copper')
    .map((d) => `1 ${COIN_NAMES[d].singular.toLowerCase()} = ${formatCurrency(COIN_VALUES[d])}`)
    .join(', ');
  return {
    heading: 'Your coins and keeping',
    views,
    view: shown,
    facts:
      `<dl class="ui-kv shop-coins">${rows || '<dt>No coins</dt><dd></dd>'}${room}${spilled}</dl>` +
      `<div class="ui-note">${escapeHtml(rate)}.</div>`,
    offers: [
      {
        act: 'compact',
        key: 'E',
        label: 'Exchange coins',
        detail: 'Trades copper and silver for gold of the same worth: fewer coins, so your purse holds more.',
        priceCp: 0,
        disabled: held.length === 0,
      },
    ],
  };
}

/** The trainer's keys for teaching skills, in the pack's order: not her other offer's (R). */
const TEACH_KEYS = ['W', 'Y', 'U', 'V'];

function trainerPanel(engine: GameEngine): ServicePanel {
  const companion = engine.companion;
  const fallen = engine.deadCompanionRecord;
  const away = engine.dismissedCompanion;
  const status = companion
    ? `${companion.name}: health ${companion.hp} / ${companion.maxHp}.`
    : fallen
      ? `${fallen.name} has fallen and can be revived.`
      : away
        ? `${away.name} is not at your side.`
        : 'You have no companion yet.';
  return {
    heading: 'Companion training',
    facts: `<div class="ui-note">${escapeHtml(status)}</div>`,
    offers: [
      {
        act: 'revive',
        key: 'R',
        label: 'Revive your companion',
        detail: fallen && !companion ? 'Brings a fallen companion back.' : 'Only a fallen companion can be revived.',
        priceCp: TrainerService.REVIVE_COST_CP,
        disabled: !fallen || Boolean(companion),
      },
      // The pack's skills (`TownServicesDefinition.trainerSkills`), each on a key of its own.
      ...(engine.manifest.town?.services?.trainerSkills ?? []).slice(0, TEACH_KEYS.length).map((skill, i) => ({
        act: 'teach' as const,
        key: TEACH_KEYS[i],
        arg: skill.id,
        label: `Teach ${skill.name}`,
        detail: !companion
          ? 'You need a companion at your side to teach.'
          : companion.unlockedSkills.includes(skill.id)
            ? `${companion.name} already knows this.`
            : skill.description,
        priceCp: TrainerService.TEACH_SKILL_COST_CP,
        disabled: !companion || companion.unlockedSkills.includes(skill.id),
      })),
    ],
  };
}

function runeSmithPanel(engine: GameEngine): ServicePanel {
  const rune = findRuneOfReturn(engine.player);
  const smith = resolveBranding(engine.manifest).runeSmithName;
  const config = engine.manifest?.runeOfReturn;
  const awakened = Boolean(engine.player?.hasDiscoveredRune);
  let lines: string[];
  if (rune && awakened) {
    lines = [
      `Rune of Return: ${rune.charges} of ${rune.maxCharges} charges.`,
      engine.player?.deepestRecallFloor
        ? `Its rift is open to floor ${engine.player.deepestRecallFloor}. Use the rune in town to go back.`
        : 'Attuned and ready to recall you from the depths.',
    ];
  } else if (rune) {
    lines = [`You carry a dormant rune. Speak with ${smith} to awaken it.`];
  } else {
    const floor = config?.acquisition?.floor;
    const where = config?.whereaboutsHint ?? `an ancient vault ${floor ? `on floor ${floor}` : 'in the depths'}`;
    lines = ['You have not found the Rune of Return.', `${smith.charAt(0).toUpperCase()}${smith.slice(1)} speaks of ${where}.`];
  }
  return {
    heading: 'Rune of Return',
    facts: lines.map((l) => `<div class="ui-note">${escapeHtml(l)}</div>`).join(''),
    offers: [
      {
        act: 'rune-ranks',
        key: 'U',
        label: 'Open the rune ranks',
        detail: awakened ? 'Spend level points on the rune, on the Character tab.' : `Locked until ${smith} awakens your rune.`,
        disabled: !awakened,
      },
    ],
  };
}

/** A townsperson with no shop or service: the advice the pack gives them, if any. */
function townspersonPanel(engine: GameEngine, npc: NPC): ServicePanel | null {
  const advice = engine.manifest?.town?.npcs?.find((d) => d.id === npc.id)?.advice;
  if (!advice) return null;
  return { heading: 'Local advice', facts: `<div class="ui-note">${escapeHtml(advice)}</div>`, offers: [] };
}

/**
 * The pact keeper's offers: seal or renounce each pact, numbered 1-9. A pact holds until
 * the hero comes back here (`manifest.pactKeeperNpcId`).
 */
function pactOffers(engine: GameEngine): ServiceOffer[] {
  return engine.pacts.getAllPacts().slice(0, 9).map((pact, i) => {
    const sealed = engine.pacts.isPactActive(pact.id);
    return {
      act: 'pact' as const,
      arg: pact.id,
      key: String(i + 1),
      label: `${sealed ? 'Renounce' : 'Seal'} the ${pact.name}`,
      detail: `${sealed ? 'Sealed. ' : ''}Cost: ${pact.curseDescription}. Reward: ${pact.rewardDescription}.`,
    };
  });
}

const PACT_NOTE =
  '<div class="ui-note">A pact makes the dungeon harder and pays more for it. It holds until you come back here to renounce it.</div>';

/** The pact keeper's own list, beside his other lists. */
const PACTS_VIEW = 'pacts';

/**
 * The panel for a townsperson who isn't a merchant; null when they only greet. The pact
 * keeper's pacts are a list of their own, a tab beside whatever else he offers.
 */
export function servicePanelFor(engine: GameEngine, npc: NPC, selected = 0, view = '', restat?: RestatChoice): ServicePanel | null {
  const keeper = engine.manifest?.pactKeeperNpcId && npc.id === engine.manifest.pactKeeperNpcId;
  const offers = keeper ? pactOffers(engine) : [];
  const pactsOpen = view === PACTS_VIEW && offers.length > 0;
  const panel = basePanelFor(engine, npc, selected, pactsOpen ? '' : view, restat);
  if (offers.length === 0) return panel;
  const pacts: ServicePanel = { heading: 'Pacts', facts: PACT_NOTE, offers };
  if (!panel) return pacts;
  const views = panel.views ?? [{ id: panel.view ?? 'services', label: panel.heading }];
  const tabs = [...views, { id: PACTS_VIEW, label: 'Pacts', count: offers.length }];
  return pactsOpen ? { ...pacts, views: tabs, view: PACTS_VIEW } : { ...panel, views: tabs, view: panel.view ?? views[0].id };
}

function basePanelFor(engine: GameEngine, npc: NPC, selected: number, view: string, restat?: RestatChoice): ServicePanel | null {
  const attunementNpcId = engine.manifest?.runeOfReturn?.attunementNpcId;
  if (attunementNpcId && npc.id === attunementNpcId) return runeSmithPanel(engine);
  switch (npc.role) {
    case 'priest':
      return templePanel(engine, selected);
    case 'sage':
      return sagePanel(engine, selected, view, restat);
    case 'banker':
      return bankerPanel(engine, selected, view);
    case 'trainer':
      return trainerPanel(engine);
    default:
      return townspersonPanel(engine, npc);
  }
}

/** The one price format, "Free" for no charge, and nothing where nothing is sold. */
export function priceText(priceCp: number | undefined): string {
  if (priceCp === undefined) return '';
  return priceCp > 0 ? formatCurrency(priceCp) : 'Free';
}

export function servicePanelHtml(panel: ServicePanel): string {
  const offers = panel.offers
    .map(
      (o) => `
      <div class="shop-offer${o.disabled ? ' is-disabled' : ''}">
        <div class="shop-offer-text">
          <div class="shop-offer-label">${escapeHtml(o.label)}</div>
          <div class="ui-note">${escapeHtml(o.detail)}</div>
        </div>
        <div class="shop-price ui-num">${escapeHtml(priceText(o.priceCp))}</div>
        <button type="button" class="ui-btn ui-btn--sm" data-act="${o.act}"${o.arg ? ` data-arg="${escapeHtml(o.arg)}"` : ''}${o.disabled ? ' disabled' : ''}>${escapeHtml(o.disabled ? 'Unavailable' : 'Choose')} ${keyChip(o.key)}</button>
      </div>`
    )
    .join('');
  const choices = (panel.choices ?? [])
    .map((row, i) => {
      const on = i === panel.selected;
      return `<button type="button" class="bs-row shop-choice${on ? ' is-selected' : ''}" role="option" aria-selected="${on}" data-choice="${i}">${row}</button>`;
    })
    .join('');
  const views = (panel.views ?? [])
    .map(
      (v) =>
        `<button type="button" class="st-subtab" role="tab" aria-selected="${v.id === panel.view}" data-act="view" data-arg="${escapeHtml(v.id)}">${escapeHtml(v.label)}${v.count === undefined ? '' : ` <span class="ui-faint">${v.count}</span>`}</button>`
    )
    .join('');
  return `
    <section class="ui-card shop-service">
      <h3 class="ui-h">${escapeHtml(panel.heading)}</h3>
      ${views ? `<div class="st-subtabs" role="tablist">${views}</div>` : ''}
      ${panel.facts ?? ''}
      ${choices ? `<div class="ui-inset ui-scroll shop-choices" role="listbox" aria-label="Choose one">${choices}</div>` : ''}
      ${offers ? `<div class="shop-offers">${offers}</div>` : ''}
    </section>`;
}
