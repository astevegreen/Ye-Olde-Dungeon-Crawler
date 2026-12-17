import { UseCompanionSkillAction } from '../actions/companionSkill';
import { LootFromContainerAction, StoreInContainerAction } from '../actions/inventory-actions';
import { growCompanion } from '../combat/lastStand';
import { itemOf, refused, turnResult, type CommandTable } from './commandContext';

/**
 * Companions & Pet Progression, Phase 2 (docs/architecture/content-companions.md): the
 * companion's pack is a plain Container, so a transfer reuses the existing
 * container-transfer actions rather than needing new ones.
 */
export const COMPANION_COMMANDS: CommandTable = {
  transfer_to_companion: (ctx, p) => {
    const { player, companion } = ctx.engine;
    if (!companion) return refused('You have no companion to give items to.');
    const item = itemOf(ctx, p);
    return item ? turnResult(ctx.act(new StoreInContainerAction(player, companion.inventory.primaryPack, item))) : refused('Item not found.');
  },
  transfer_from_companion: (ctx, p) => {
    const { player, companion } = ctx.engine;
    if (!companion) return refused('You have no companion to take items from.');
    const item = itemOf(ctx, p);
    return item ? turnResult(ctx.act(new LootFromContainerAction(player, companion.inventory.primaryPack, item))) : refused('Item not found.');
  },
  // A skill the companion learned from the trainer ('trainer_teach_skill'), doing what the pack's
  // `TrainerSkillDefinition.effect` says. An order, so it spends the hero's turn.
  use_companion_skill: ({ engine, act }, p) => turnResult(act(new UseCompanionSkillAction(engine.player, p.skillId as string))),
  // The hero's companion called to their side, or sent away (Shift+C).
  summon_companion: ({ engine }, p) => {
    const id = p.companionId as string | undefined;
    const summoned = id ? engine.summonCompanion(id) : null;
    growCompanion(engine, summoned);
    return { success: summoned !== null };
  },
  dismiss_companion: ({ engine }) => {
    if (!engine.companion) return { success: false };
    engine.dismissCompanion();
    return { success: true };
  },
};
