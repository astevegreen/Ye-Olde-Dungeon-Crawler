import { KNOCKING_EVENT } from './trailOfTheTaken';
import { WARD_DRANK_EVENT } from './wardedThrall';
import type { ActionHook, GameContentManifest } from '../../engine';
import { getFlag, setFlag } from '../../engine';

/**
 * The first-time hints (`manifest.firstTimeHints`): one short note the first time a hero
 * meets each system, at the foot of the sidebar. `{key:<action>}` names the bound key.
 */
export const COTW_FIRST_TIME_HINTS: NonNullable<GameContentManifest['firstTimeHints']> = {
  altar: {
    title: 'Altars',
    showOn: [{ type: 'altar_reached' }],
    text: 'Each god\'s altar works one rite on your grimoires. Tyr doubles one slot\'s lend, Hel is free: she re-picks a grimoire\'s stats or adds a slot, and clears your debt. Odin forges a second element onto a spell, and Loki gambles with fate. The rest ask an offering burnt on them. Step away and the altar waits for you.',
  },
  searching: {
    title: 'Hidden doors',
    showOn: [{ type: KNOCKING_EVENT }],
    text: 'Some doors are hidden in the rock. Stand near the wall and search with {key:search}; it can take a few tries.',
  },
  wardedThrall: {
    title: 'Warded foes',
    showOn: [{ type: WARD_DRANK_EVENT }],
    text: 'The runes on a Warded Thrall drink Magic Arrow whole. Save your Seiðr: it is slow and brittle, so walk into it and strike with your weapon.',
  },
  killRite: {
    title: 'Kill rites',
    showOn: [{ type: 'kill_rite_performed' }],
    text: 'Slay a learning stone\'s shard-carrier by its kind\'s kill rite and the stone offers its spell on the spot. The first of a kind slain so also leaves a rune. The Bestiary ({key:compendium}) hints at each rite.',
  },
  pactKeeper: {
    title: 'Pacts',
    text: 'Sage Mimir seals pacts: a curse you carry for a reward. A pact holds until you come back to him to renounce it; the Pacts tab ({key:pact}) lists those you carry.',
  },
  companion: {
    title: 'Your companion',
    text: 'Your companion follows you and fights at your side. {key:companion_call} calls it or sends it away, and {key:companion_skill} has it use a skill it has learned.',
  },
  renown: {
    title: 'Renown',
    text: 'Your deeds earn renown, shown under your name. Earn enough and you win a title.',
  },
  runeOfReturn: {
    title: 'The Rune of Return',
    text: 'A Rune of Return carries you home to Bjarnarhaven. Thrain the Rune-Smith awakens a dormant one; once it is awake, {key:channel_rune_of_return} channels it, and you must keep still while it works.',
  },
  factionStanding: {
    title: 'Standing',
    text: 'Your standing with a faction has moved. The Story tab ({key:story}) shows where you stand with each one you have met.',
  },
  story: {
    title: 'Your saga',
    text: 'A deed of your saga is done. The Story tab ({key:story}) keeps the saga: the goal ahead, the deeds behind you, and riddles for those still to come.',
  },
  grimoire: {
    title: 'Your grimoires',
    text: 'A spell is cast only from a grimoire slot: you pick each axis\'s stat, and where a spell sits shapes it and what it lends its neighbours. See the Spellbook ({key:cast_spell}).',
  },
  voidDebt: {
    title: 'Hrefna the völva: Void Debt',
    showOn: [{ type: 'void_debt_accrued' }],
    text: 'You cast past your Seiðr, and the Void keeps the tally as Void Debt: the deeper it runs, the harder each short cast bites back. Rest pays it down, and what still lingers below is cleared in town.',
  },
  learningStone: {
    title: 'Hrefna the völva: the stone',
    // Only a read that taught a spell: taking the Essence-Rune teaches nothing to slot.
    showOn: [{ type: 'learning_stone_read', where: { learned: true } }],
    text: 'A spell taken from a stone sits in a grimoire slot, and only from a slot is it cast. An axis left unpicked waits for you to choose its stat: open the Spellbook ({key:cast_spell}) and pick it.',
  },
  unidentified: {
    title: 'Unknown things',
    text: 'Much of what the deep gives up hides its true name: Sage Mimir in town names such things for a fee, and a Scroll of Identify names one at once. At Intelligence 20 you may take the Lore-Keeper gift: each time you take the stairs, it names what you have carried since the last stairs.',
  },
  shardCarrier: {
    title: 'Hrefna the völva: the shard-carrier',
    text: 'It dreams with a shard. Let it sleep, or wake it your own way.',
  },
  grimoireFull: {
    title: 'Hrefna the völva: a full grimoire',
    text: "Every slot is full, so the new spell waits in your Spellbook ({key:cast_spell}). Forget a spell, or give one as an altar's offering, and its slot is free, but that spell is gone for the rest of this run: neither a stone nor Astrid's rune tablets teach it again. From floor 31 down, Hel's altar adds a slot instead.",
  },
};

const MEGIN_TOLD_FLAG = 'cotw_told_megin';

/** Once per hero, under the first kill that pays: what the pack's word for experience means. */
export const MEGIN_GLOSS_HOOK: ActionHook = {
  id: 'cotw-megin-gloss',
  phase: 'post',
  actionType: '*',
  execute: ({ engine }) => {
    const { player, worldState } = engine;
    if (getFlag(worldState, MEGIN_TOLD_FLAG) || (player.xp <= 0 && player.level <= 1)) return;
    setFlag(worldState, MEGIN_TOLD_FLAG, true);
    engine.log('Megin is the might you win from the slain. Gather enough and you grow stronger.');
  },
};
