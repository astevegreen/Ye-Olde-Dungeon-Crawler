import type { GameState } from './gameState';
import { statPointsBadge } from '../statPointsBadge';
import type { MenuFooter, MenuHost, MenuTab } from './menuTab';
import type { AttributeMilestoneTrigger, AttributeScalingConfig, ChoiceDefinition, PerkDefinition, Player, ProgressionConfig } from '../../engine';
import {
  HP_PER_CONSTITUTION,
  MANA_PER_INTELLIGENCE,
  RUNE_TOTAL_POINTS_CAP,
  RUNE_TRACK_MAX,
  attributeScalingOf,
  computeChannelTime,
  computeDepthBonus,
  dexterityEvasion,
  findRuneOfReturn,
  formatCurrency,
  getBankingRetentionPct,
  getMaxCarryWeight,
  getPlayerTotalCp,
  getTotalRuneMasteryPoints,
  levelUpHealShare,
  meleeHitPercent,
  resolveManaTerms,
  spellPowerMultiplier,
  statusDisplayName,
  strengthMeleeBonus,
  TRAP_SENSE_RANGE,
  trapDodgeChance,
  trapSpotChance,
  type ManaTerms,
  type RuneOfReturnTrack,
} from '../../engine';
import {
  ATTRIBUTE_KEYS,
  AttributeAllocationDraft,
  runeRank,
  type AttributeKey,
  type PlanKey,
} from '../attributeAllocationDraft';
import { resolveBranding } from '../branding';
import { isAmbientDuration, statusDetail } from '../sidebar/sidebarModel';
import { escapeHtml, keyChip } from '../html';
import { carryLimitsText, formatKg, formatPlayerLoad } from '../units';
import { spellPower } from '../spellPower';
import { focusIsOn, focusMark, restoreFocus } from '../keepFocus';

/** The pack's rules the previews read: what attributes do in combat, and what a level heals. */
interface AttributeRules {
  scaling: AttributeScalingConfig;
  progression: ProgressionConfig | undefined;
}

interface AttributeMeta {
  key: AttributeKey;
  label: string;
  letter: string;
  code: string;
  /** {mana} is filled from the pack's terms where the text is shown. */
  description: (rules: AttributeRules) => string;
  /** What the attribute does at `value`, against `value - planned` when points are planned. */
  preview: (player: Player, value: number, planned: number, mana: ManaTerms, rules: AttributeRules) => string;
}

/** A stand-in actor at one attribute value, for the engine's own formulas. */
const at = (player: Player, key: AttributeKey, value: number): Player => Object.assign(Object.create(Object.getPrototypeOf(player)), player, { [key]: value });
const pct = (fraction: number): string => `${Math.round(fraction * 100)}%`;
const signedPct = (fraction: number): string => `${fraction >= 0 ? '+' : ''}${Math.round(fraction * 100)}%`;

const up = (text: string | number): string => `<span class="ui-up">${text}</span>`;
const fromTo = (from: string | number, to: string | number, unit = ''): string =>
  from === to ? `${to}${unit}` : `${from} → ${up(`${to}${unit}`)}`;
const signed = (n: number): string => (n >= 0 ? `+${n}` : `${n}`);

/** Every number here comes from the engine's own formulas, so the preview is what you get. */
const ATTRIBUTES: AttributeMeta[] = [
  {
    key: 'strength',
    label: 'Strength',
    letter: 'S',
    code: 'KeyS',
    description: ({ scaling }) =>
      scaling.meleeDamagePerStrength
        ? `Melee damage, ${scaling.meleeDamagePerStrength} per point above ${scaling.baseline ?? 10}; how much you can carry.`
        : 'How much you can carry.',
    preview: (p, v, n, _mana, { scaling }) => {
      const parts = [];
      if (scaling.meleeDamagePerStrength) {
        parts.push(`Melee damage ${fromTo(signed(strengthMeleeBonus(at(p, 'strength', v - n), scaling)), signed(strengthMeleeBonus(at(p, 'strength', v), scaling)))}`);
      }
      const carryWith = (strength: number) => formatKg(getMaxCarryWeight(at(p, 'strength', strength).carryStrength));
      parts.push(`Carry ${fromTo(carryWith(v - n), carryWith(v), ' kg')}`);
      return parts.join(' · ');
    },
  },
  {
    key: 'dexterity',
    label: 'Dexterity',
    letter: 'D',
    code: 'KeyD',
    description: ({ scaling }) =>
      scaling.meleeHitPercentPerDexterity || scaling.evasionPerDexterity
        ? `Hitting in melee and evading blows (per point above ${scaling.baseline ?? 10}: ${scaling.meleeHitPercentPerDexterity ?? 0}% to hit, ${Math.round((scaling.evasionPerDexterity ?? 0) * 100)}% evasion); leaping clear of traps you spring, and disarming them.`
        : 'Leaping clear of traps you spring, and disarming them.',
    preview: (p, v, n, _mana, { scaling }) => {
      const parts = [];
      if (scaling.meleeHitPercentPerDexterity) {
        parts.push(`Melee hit ${fromTo(meleeHitPercent(at(p, 'dexterity', v - n), scaling), meleeHitPercent(at(p, 'dexterity', v), scaling), '%')}`);
      }
      if (scaling.evasionPerDexterity) {
        parts.push(`evasion ${fromTo(pct(dexterityEvasion(at(p, 'dexterity', v - n), scaling)), pct(dexterityEvasion(at(p, 'dexterity', v), scaling)))}`);
      }
      parts.push(`trap dodge ${fromTo(pct(trapDodgeChance(at(p, 'dexterity', v - n))), pct(trapDodgeChance(at(p, 'dexterity', v))))}`);
      return parts.join(' · ');
    },
  },
  {
    key: 'constitution',
    label: 'Constitution',
    letter: 'C',
    code: 'KeyC',
    description: ({ progression }) =>
      progression?.levelUpHeal
        ? `Maximum health, ${HP_PER_CONSTITUTION} per point, and how much of it a level-up restores.`
        : `Maximum health, ${HP_PER_CONSTITUTION} per point.`,
    preview: (p, v, n, _mana, { progression }) => {
      const parts = [`Health ${fromTo(p.maxHp, p.maxHp + n * HP_PER_CONSTITUTION)}`];
      if (progression?.levelUpHeal) {
        parts.push(`level-up heal ${fromTo(pct(levelUpHealShare(progression, v - n)), pct(levelUpHealShare(progression, v)))}`);
      }
      return parts.join(' · ');
    },
  },
  {
    key: 'intelligence',
    label: 'Intelligence',
    letter: 'I',
    code: 'KeyI',
    description: ({ scaling }) =>
      scaling.spellPowerPerIntelligence
        ? `Spell power, ${Math.round(scaling.spellPowerPerIntelligence * 100)}% per point above ${scaling.baseline ?? 10}; maximum {mana}, ${MANA_PER_INTELLIGENCE} per point; spotting traps within ${TRAP_SENSE_RANGE} tiles each turn, and searching for traps and secret doors.`
        : `Maximum {mana}, ${MANA_PER_INTELLIGENCE} per point; spotting traps within ${TRAP_SENSE_RANGE} tiles each turn, and searching for traps and secret doors.`,
    preview: (p, v, n, mana, { scaling }) => {
      const parts = [];
      if (scaling.spellPowerPerIntelligence) {
        parts.push(`Spell power ${fromTo(signedPct(spellPowerMultiplier(at(p, 'intelligence', v - n), scaling) - 1), signedPct(spellPowerMultiplier(at(p, 'intelligence', v), scaling) - 1))}`);
      }
      parts.push(
        `${mana.name} ${fromTo(p.maxMana, p.maxMana + n * MANA_PER_INTELLIGENCE)}`,
        `trap spotting ${fromTo(pct(trapSpotChance(at(p, 'intelligence', v - n))), pct(trapSpotChance(at(p, 'intelligence', v))))} a turn`,
      );
      return parts.join(' · ');
    },
  },
];

interface RuneTrackMeta {
  track: RuneOfReturnTrack;
  key: string;
  code: string;
  /** The track's effect now, and after the planned ranks: "Recall in 6 → 5 turns here". */
  effect: (now: number, after: number, floor: number) => string;
}

const RUNE_TRACK_META: RuneTrackMeta[] = [
  {
    track: 'celerity',
    key: '1',
    code: 'Digit1',
    effect: (now, after, floor) => `Recall in ${fromTo(computeChannelTime(now, floor), computeChannelTime(after, floor))} turns here`,
  },
  {
    track: 'weave',
    key: '2',
    code: 'Digit2',
    effect: (now, after) => {
      const pct = (rank: number) => Math.round(getBankingRetentionPct(rank) * 100);
      return `A broken channel keeps ${fromTo(pct(now), pct(after), '%')}`;
    },
  },
  {
    track: 'mobility',
    key: '3',
    code: 'Digit3',
    effect: (now, after) =>
      now > 0 ? 'You can move while channelling' : after > 0 ? up('Move while channelling') : 'Lets you move while channelling',
  },
];

/** Fills an attribute text's {mana}/{unit} placeholders with the pack's terms. */
export function fillManaTerms(text: string, mana: ManaTerms): string {
  return text.replace(/\{mana\}/g, mana.name).replace(/\{unit\}/g, mana.unit);
}

/**
 * The Character tab (ADR-0011): who you are, and the only place a level's points are
 * spent — on attributes and on Rune of Return ranks alike. Leveling up opens it.
 * Points are planned until Accept; Esc leaves the menu and keeps them unspent.
 */
export class CharacterTab implements MenuTab {
  public readonly id = 'character';
  public readonly label = 'Character';
  public readonly hotkeyActionId = 'character_menu';

  private container: HTMLElement | null = null;
  private state: GameState | null = null;
  private host?: MenuHost;
  public onAllocateCallback?: () => void;
  /** This session's planned points; nothing reaches the player until `accept()`. */
  private readonly draft = new AttributeAllocationDraft();
  /** Keys typed just before the tab opened (leveling mid-move) are dropped until then. */
  private focusRuneOnActivate = false;

  public bindHost(host: MenuHost): void {
    this.host = host;
  }

  /** The next activation scrolls the Rune of Return ranks into view and marks them. */
  public focusRuneSection(): void {
    this.focusRuneOnActivate = true;
  }

  /** "+1 pt" / "+N pts" on the tab while stat points wait to be spent. */
  public badge(state: GameState): string | null {
    return statPointsBadge(state.player.unspentStatPoints)?.text ?? null;
  }

  /** What a screen reader says for the badge: "1 stat point to spend". */
  public badgeLabel(state: GameState): string | null {
    return statPointsBadge(state.player.unspentStatPoints)?.label ?? null;
  }

  public mount(container: HTMLElement): void {
    this.container = container;
  }

  public onActivate(state: GameState): void {
    this.state = state;
    this.draft.clear();
    this.render();
    if (this.focusRuneOnActivate) {
      this.focusRuneOnActivate = false;
      const rune = this.container?.querySelector<HTMLElement>('.ch-rune');
      if (rune) {
        if (typeof rune.scrollIntoView === 'function') rune.scrollIntoView({ block: 'nearest' });
        rune.className += ' ui-glow';
      }
    }
  }

  public unmount(): void {
    if (this.container) {
      this.container.innerHTML = '';
      this.container = null;
    }
  }

  /** Plans one point into an attribute or a rune track. */
  public allocate(key: PlanKey): boolean {
    const player = this.state?.player;
    if (!player || !this.draft.add(key, player)) return false;
    this.render();
    return true;
  }

  /** Takes back one point planned this session; locked-in points can't be removed. */
  public deallocate(key: PlanKey): boolean {
    if (!this.draft.remove(key)) return false;
    this.render();
    return true;
  }

  public undo(): boolean {
    if (!this.draft.undo()) return false;
    this.render();
    return true;
  }

  public redo(): boolean {
    const player = this.state?.player;
    if (!player || !this.draft.redo(player)) return false;
    this.render();
    return true;
  }

  public reset(): boolean {
    if (!this.draft.reset()) return false;
    this.render();
    return true;
  }

  /** Locks the planned points into the player. */
  public accept(): boolean {
    const state = this.state;
    if (!state?.player || this.draft.total === 0) return false;
    const summary = this.draft.describe(resolveBranding(state.engine.manifest).runeTrackNames);
    const spent = this.draft.commit(state.player);
    if (spent > 0) {
      const left = state.player.unspentStatPoints;
      const remain = left === 0 ? 'No points remain' : left === 1 ? '1 point remains' : `${left} points remain`;
      state.engine.log(`Points spent: ${summary}. ${remain}.`);
      this.onAllocateCallback?.();
    }
    this.render();
    return true;
  }

  public handleKeyDown(e: KeyboardEvent): boolean {
    const player = this.state?.player;
    if (!player) return false;
    const code = e.code;

    const consumed = (done: boolean): boolean => {
      if (done) e.preventDefault();
      return done;
    };

    if (code === 'Enter' || code === 'NumpadEnter') return consumed(this.accept());
    if (code === 'KeyZ' && !e.shiftKey) return consumed(this.undo());
    if (code === 'KeyY' || (code === 'KeyZ' && e.shiftKey)) return consumed(this.redo());
    if (code === 'KeyR') return consumed(this.reset());

    const attr = ATTRIBUTES.find((a) => a.code === code);
    if (attr) return consumed(e.shiftKey ? this.deallocate(attr.key) : this.allocate(attr.key));

    const rune = player.hasDiscoveredRune ? RUNE_TRACK_META.find((t) => t.code === code) : undefined;
    if (rune) return consumed(e.shiftKey ? this.deallocate(rune.track) : this.allocate(rune.track));

    return false;
  }

  public footer(): MenuFooter {
    const player = this.state?.player;
    const planned = this.draft.total;
    const keys = [
      { keys: ['S', 'D', 'C', 'I'], label: 'plan a point' },
      { keys: ['Shift'], label: '+key remove' },
      { keys: ['Z'], label: 'undo' },
    ];
    if (player?.hasDiscoveredRune) keys.splice(1, 0, { keys: ['1', '2', '3'], label: 'rune ranks' });
    return {
      keys,
      escLabel: player && player.unspentStatPoints > 0 ? 'close, keep points' : 'close',
      actions: [
        { id: 'reset', label: 'Reset', disabled: planned === 0, run: () => this.reset() },
        {
          id: 'accept',
          label: planned > 0 ? `Accept ${planned} point${planned === 1 ? '' : 's'}` : 'Accept',
          key: 'Enter',
          primary: true,
          disabled: planned === 0,
          run: () => this.accept(),
        },
      ],
    };
  }

  public render(): void {
    if (!this.container || !this.state) return;
    const player = this.state.player;
    const manifest = this.state.manifest ?? this.state.engine.manifest;
    const mana = resolveManaTerms(manifest);

    // Each plan redraws the tab; its columns keep their scroll (they jumped to the top).
    const columns = (): HTMLElement[] =>
      typeof this.container?.querySelectorAll === 'function' ? [...this.container.querySelectorAll<HTMLElement>('.ch-grid > .ui-col')] : [];
    const scrolled = columns().map((c) => c.scrollTop);

    const focused = focusMark(this.container);
    const planKey = focusIsOn(this.container, 'button[data-plan]') ? (document.activeElement as HTMLElement).getAttribute('data-plan') : null;
    this.container.innerHTML = `
      <div class="ui-tabgrid ch-grid">
        <div class="ui-col ui-scroll">${this.renderIdentity(player, mana)}</div>
        <div class="ui-col ui-scroll">${this.renderAllocation(player, mana)}${this.renderMilestones(player)}${this.renderPerks(player, mana)}</div>
        <div class="ui-col ui-scroll">${this.renderDiff(player, mana)}${this.renderRune(player)}</div>
      </div>
    `;
    // The button that was pressed keeps focus while it is enabled; else the same stat's other button, and with both disabled the tab itself.
    restoreFocus(this.container, focused, planKey ? `button[data-plan="${planKey}"]:not([disabled])` : undefined);
    columns().forEach((c, i) => {
      if (scrolled[i]) c.scrollTop = scrolled[i];
    });

    if (typeof this.container.querySelectorAll === 'function') {
      this.container.querySelectorAll<HTMLButtonElement>('button[data-plan]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const key = btn.getAttribute('data-plan') as PlanKey | null;
          if (!key) return;
          if (btn.getAttribute('data-op') === 'remove') this.deallocate(key);
          else this.allocate(key);
        });
      });
    }
    this.host?.refreshChrome();
  }

  private manifest(): GameState['manifest'] {
    return this.state!.manifest ?? this.state!.engine.manifest;
  }

  private renderIdentity(player: Player, mana: ManaTerms): string {
    const branding = resolveBranding(this.manifest());
    const floor = this.state!.currentFloor;
    const difficulty = player.difficulty ?? 'medium';
    const xpPct = player.isAtLevelCap ? 100 : Math.min(100, (100 * player.xp) / Math.max(1, player.xpToNextLevel));
    const actionCost = player.getActionCost(100);
    const speed = actionCost === 100 ? 'normal' : actionCost > 100 ? 'slowed' : 'hastened';
    const loadLimit = getMaxCarryWeight(player.carryStrength);
    const gear = (total: number, base: number): string =>
      total === base ? `${total}` : `${total} <span class="ui-faint">(${base} ${total > base ? '+' : '−'} gear)</span>`;
    const resistances = Object.entries(player.elementalResistances)
      .filter(([, affinity]) => affinity && affinity !== 'neutral')
      .map(([element, affinity]) => `${escapeHtml(element)} ${escapeHtml(String(affinity))}`);
    const conditions = player.statusManager
      .getAll()
      .map((eff) => {
        const name = statusDisplayName(this.manifest(), eff.type);
        const facts = [statusDetail(this.manifest(), eff), isAmbientDuration(eff.duration) ? undefined : `${eff.duration} turns`].filter(Boolean);
        return escapeHtml(facts.length > 0 ? `${name} (${facts.join('; ')})` : name);
      });

    return `
      <div class="ui-card">
        <div class="ch-name">${escapeHtml(player.name)}</div>
        <div class="ui-muted">Level <span class="ui-num">${player.level}</span> · ${escapeHtml(difficulty.charAt(0).toUpperCase() + difficulty.slice(1))}</div>
        <div class="ch-xp ui-note"><span>${escapeHtml(branding.xpName)}</span><span class="ui-num">${player.isAtLevelCap ? 'at its height' : `${player.xp} / ${player.xpToNextLevel}`}</span></div>
        <div class="ui-bar"><i style="width: ${xpPct.toFixed(1)}%; background: var(--ui-xp)"></i></div>
      </div>
      <div class="ui-card">
        <div class="ui-h">Vitals</div>
        <dl class="ui-kv">
          <dt>Health</dt><dd class="ui-num">${player.hp} / ${player.maxHp}</dd>
          <dt>${escapeHtml(mana.name)}</dt><dd class="ui-num">${player.mana} / ${player.maxMana}</dd>
          <dt>Attack</dt><dd class="ui-num">${gear(player.attack, player.baseAttackValue)}</dd>
          <dt>Defense</dt><dd class="ui-num">${gear(player.defense, player.baseDefenseValue)}</dd>
          <dt>Load</dt><dd class="ui-num">${formatPlayerLoad(player)}</dd>
          <dt>Speed</dt><dd>${speed}</dd>
          <dt>Money</dt><dd class="ui-num">${escapeHtml(formatCurrency(getPlayerTotalCp(player)))}</dd>
          <dt>Depth</dt><dd>${floor === 0 ? escapeHtml(branding.townName) : `Floor <span class="ui-num">${floor}</span>`}</dd>
        </dl>
        <div class="ui-note" title="Above half the limit you are Burdened; above three quarters, Overburdened; above the limit you cannot move.">${carryLimitsText(loadLimit)}</div>
      </div>
      <div class="ui-card">
        <div class="ui-h">Resistances</div>
        <div class="ui-muted">${resistances.length > 0 ? resistances.join(', ') : 'None yet. Some armor and potions grant them.'}</div>
        ${conditions.length > 0 ? `<div class="ui-h ch-subh">Conditions</div><div class="ui-muted">${conditions.join(', ')}</div>` : ''}
      </div>
    `;
  }

  private renderAllocation(player: Player, mana: ManaTerms): string {
    const remaining = this.draft.remaining(player);
    const planned = this.draft.total;
    const banner =
      player.unspentStatPoints > 0
        ? `<div class="ch-points"><b class="ui-num">${remaining}</b><div><div class="ch-points-title">point${remaining === 1 ? '' : 's'} left to spend</div>
             <div class="ui-note">${planned > 0 ? `${planned} planned. ` : ''}Nothing is spent until you accept, and you can undo freely.</div></div></div>`
        : `<div class="ch-points is-empty"><b class="ui-num">0</b><div><div class="ch-points-title">points to spend</div>
             <div class="ui-note">You earn more each time you level up.</div></div></div>`;

    const rules = this.rules();
    const rows = ATTRIBUTES.map((meta) => {
      const n = this.draft.get(meta.key);
      const value = player[meta.key] + n;
      return `
        <div class="ch-attr">
          <span class="ch-attr-key">${meta.letter}</span>
          <div class="ch-attr-main">
            <div><span class="ch-attr-name">${meta.label}</span> <span class="ch-attr-val ui-num">${player[meta.key]}</span>${n > 0 ? ` ${up(`+${n}`)}` : ''}</div>
            <div class="ui-note">${escapeHtml(fillManaTerms(meta.description(rules), mana))}</div>
            <div class="ch-attr-prev ui-num">${meta.preview(player, value, n, mana, rules)}</div>
          </div>
          <div class="ch-ctl">${this.renderStepper(meta.key, n, this.draft.canAdd(meta.key, player), meta.label)}</div>
        </div>`;
    }).join('');

    return `${banner}<div class="ui-card ch-attrs">${rows}</div>`;
  }

  private renderStepper(key: PlanKey, planned: number, canAdd: boolean, label: string): string {
    return `
      <button type="button" class="ch-pm" data-plan="${key}" data-op="remove" ${planned > 0 ? '' : 'disabled'} aria-label="Remove a planned point from ${label}">−</button>
      <span class="ch-planned ui-num">${planned > 0 ? `+${planned}` : ''}</span>
      <button type="button" class="ch-pm is-add" data-plan="${key}" data-op="add" ${canAdd ? '' : 'disabled'} aria-label="Plan a point in ${label}">+</button>`;
  }

  private renderMilestones(player: Player): string {
    const manifest = this.manifest();
    const milestones: AttributeMilestoneTrigger[] = manifest?.attributeMilestones ?? [];
    const levels = manifest?.levelMilestones ?? [];
    if (milestones.length === 0 && levels.length === 0) return '';
    const flags = this.state!.worldState?.flags ?? {};
    const sagas = levels
      .map((m) => {
        const offered = Boolean(flags[`${m.id}_offered`]);
        const ready = !offered && player.level >= m.level;
        const [cls, tag] = offered ? ['is-done', 'Chosen'] : ready ? ['is-ready', 'Ready'] : ['', 'Locked'];
        const choice: ChoiceDefinition | undefined = manifest?.choices?.[m.choiceId];
        const title = choice ? choice.title : m.id.replace(/_/g, ' ');
        const detail = offered ? `Reached level ${m.level}.` : ready ? 'Ready: the choice comes on your next step.' : `Level ${player.level} / ${m.level}`;
        return `
          <div class="ch-milestone ${cls}">
            <div class="ch-milestone-head"><span>Level ${m.level}: ${escapeHtml(title)}</span><span class="ch-tag">${tag}</span></div>
            <div class="ui-note">${detail}</div>
            ${choice && !offered ? `<div class="ui-note ui-faint">Choices: ${choice.options.map((o) => escapeHtml(o.label)).join(' · ')}</div>` : ''}
          </div>`;
      })
      .join('');
    const items = milestones
      .map((m) => {
        const offered = Boolean(flags[`${m.id}_offered`]);
        const current = player[m.attribute] ?? 0;
        const ready = !offered && current >= m.threshold;
        const [cls, tag] = offered ? ['is-done', 'Unlocked'] : ready ? ['is-ready', 'Ready'] : ['', 'Locked'];
        const choice: ChoiceDefinition | undefined = manifest?.choices?.[m.choiceId];
        const title = choice ? choice.title : m.id.replace(/_/g, ' ');
        const attrLabel = m.attribute.charAt(0).toUpperCase() + m.attribute.slice(1);
        const detail = offered
          ? `Reached ${m.threshold}.`
          : ready
          ? 'Ready: the choice comes on your next step.'
          : `Progress: ${current} / ${m.threshold}`;
        return `
          <div class="ch-milestone ${cls}">
            <div class="ch-milestone-head"><span>${attrLabel} ≥ ${m.threshold}: ${escapeHtml(title)}</span><span class="ch-tag">${tag}</span></div>
            <div class="ui-note">${detail}</div>
            ${choice ? `<div class="ui-note ui-faint">Choices: ${choice.options.map((o) => escapeHtml(o.label)).join(' · ')}</div>` : ''}
          </div>`;
      })
      .join('');
    return `<div class="ui-card"><div class="ui-h">Milestones</div>${sagas}${items}</div>`;
  }

  /** The perks held, by source (`PerkDefinition`, tracker 3.6). */
  private renderPerks(player: Player, mana: ManaTerms): string {
    const perks: readonly PerkDefinition[] = player.heldPerks;
    if (perks.length === 0) return '';
    const sourceName: Record<PerkDefinition['source'], string> = { saga: 'Saga', milestone: 'Milestone', family: 'Family mastery' };
    const rows = perks
      .map(
        (p) => `
          <div class="ch-milestone is-done">
            <div class="ch-milestone-head"><span>${escapeHtml(p.name)}</span><span class="ch-tag">${sourceName[p.source]}</span></div>
            <div class="ui-note">${escapeHtml(fillManaTerms(p.description, mana))}</div>
          </div>`
      )
      .join('');
    return `<div class="ui-card"><div class="ui-h">Perks <small>${perks.length}</small></div>${rows}</div>`;
  }

  /** The pack's rules the previews read. */
  private rules(): AttributeRules {
    const manifest = this.manifest();
    return { scaling: attributeScalingOf(manifest), progression: manifest?.progressionConfig };
  }

  /** What each damage spell in the hero's quick slots deals before and after: a point's few percent can round away to nothing. */
  private spellDamageRows(player: Player, later: Player): Array<[string, number, number]> {
    const { engine } = this.state!;
    return (this.manifest()?.spells ?? [])
      .filter((s) => player.quickSpells.includes(s.id) && s.effects.some((e) => e.type === 'damage'))
      .map((s) => [`${s.name} damage`, spellPower(s, { engine, player }), spellPower(s, { engine, player: later })]);
  }

  /** "If you accept": before → after for everything the plan changes. */
  private renderDiff(player: Player, mana: ManaTerms): string {
    const { scaling, progression } = this.rules();
    const rows: Array<[string, string | number, string | number, string?]> = [];
    for (const key of ATTRIBUTE_KEYS) {
      const n = this.draft.get(key);
      if (n > 0) rows.push([ATTRIBUTES.find((a) => a.key === key)!.label, player[key], player[key] + n]);
    }
    const con = this.draft.get('constitution');
    if (con > 0) {
      rows.push(['Max health', player.maxHp, player.maxHp + con * HP_PER_CONSTITUTION]);
      if (progression?.levelUpHeal) rows.push(['Level-up heal', pct(levelUpHealShare(progression, player.constitution)), pct(levelUpHealShare(progression, player.constitution + con))]);
    }
    const int = this.draft.get('intelligence');
    if (int > 0) {
      rows.push([`Max ${mana.name}`, player.maxMana, player.maxMana + int * MANA_PER_INTELLIGENCE]);
      if (scaling.spellPowerPerIntelligence) {
        const later = at(player, 'intelligence', player.intelligence + int);
        rows.push(
          ['Spell power', signedPct(spellPowerMultiplier(player, scaling) - 1), signedPct(spellPowerMultiplier(later, scaling) - 1)],
          ...this.spellDamageRows(player, later)
        );
      }
    }
    const str = this.draft.get('strength');
    if (str > 0) {
      if (scaling.meleeDamagePerStrength) {
        rows.push(['Melee damage', signed(strengthMeleeBonus(player, scaling)), signed(strengthMeleeBonus(at(player, 'strength', player.strength + str), scaling))]);
      }
      const carryWith = (strength: number) => formatKg(getMaxCarryWeight(at(player, 'strength', strength).carryStrength));
      rows.push(['Carry limit', carryWith(player.strength), carryWith(player.strength + str), ' kg']);
    }
    const dex = this.draft.get('dexterity');
    if (dex > 0) {
      const later = at(player, 'dexterity', player.dexterity + dex);
      if (scaling.meleeHitPercentPerDexterity) rows.push(['Melee hit', meleeHitPercent(player, scaling), meleeHitPercent(later, scaling), '%']);
      if (scaling.evasionPerDexterity) rows.push(['Evasion', pct(dexterityEvasion(player, scaling)), pct(dexterityEvasion(later, scaling))]);
    }
    const trackNames = resolveBranding(this.manifest()).runeTrackNames;
    for (const meta of RUNE_TRACK_META) {
      const n = this.draft.get(meta.track);
      if (n > 0) rows.push([`${trackNames[meta.track]} rank`, runeRank(player, meta.track), runeRank(player, meta.track) + n]);
    }

    const body =
      rows.length > 0
        ? `<dl class="ui-kv ch-diff">${rows
            .map(([label, from, to, unit = '']) => `<dt>${escapeHtml(label)}</dt><dd class="ui-num"><span class="ui-faint">${from} →</span> ${from === to ? to + unit : up(to + unit)}</dd>`)
            .join('')}</dl>`
        : `<div class="ui-note">Plan a point to see what it changes.</div>`;
    return `<div class="ui-card"><div class="ui-h">If you accept</div>${body}</div>`;
  }

  /** The Rune of Return ranks, which spend the same points. */
  private renderRune(player: Player): string {
    if (!player.hasDiscoveredRune) return '';
    const floor = this.state!.currentFloor;
    const branding = resolveBranding(this.manifest());
    const rune = findRuneOfReturn(player);
    const tracks = RUNE_TRACK_META.map((meta) => {
      const name = branding.runeTrackNames[meta.track];
      const rank = runeRank(player, meta.track);
      const n = this.draft.get(meta.track);
      const max = RUNE_TRACK_MAX[meta.track];
      const after = rank + n;
      const pips = Array.from({ length: max }, (_, i) => `<i class="${i < rank ? 'on' : i < after ? 'plan' : ''}"></i>`).join('');
      // With nothing planned, show what the next rank would do.
      const target = n > 0 || rank >= max ? after : rank + 1;
      const note = rank >= max ? `${meta.effect(rank, rank, floor)} · fully learned` : meta.effect(rank, target, floor);
      return `
        <div class="ch-track">
          <div class="ch-track-main">
            <div class="ch-track-name">${keyChip(meta.key)} ${escapeHtml(name)}</div>
            <div class="ui-note${n === 0 ? ' is-next' : ''}">${note}</div>
          </div>
          <div class="ch-pips" title="Rank ${rank} of ${max}">${pips}</div>
          <div class="ch-ctl">${this.renderStepper(meta.track, n, this.draft.canAdd(meta.track, player), name)}</div>
        </div>`;
    }).join('');
    const depth = computeDepthBonus(floor);
    // From the dungeon a recall goes to town; from town, back to the floor it left (the anchor).
    const destination =
      floor > 0 ? escapeHtml(branding.townName) : player.deepestRecallFloor ? `Floor ${player.deepestRecallFloor}` : 'nowhere yet: no anchor';
    return `
      <div class="ui-card ch-rune">
        <div class="ui-h">Also spends points <small>Rune of Return</small></div>
        ${tracks}
        <dl class="ui-kv ch-rune-facts">
          <dt>Charges</dt><dd class="ui-num">${rune ? `${rune.charges} / ${rune.maxCharges}` : '0'}</dd>
          <dt>Channel here</dt><dd class="ui-num">${computeChannelTime(runeRank(player, 'celerity'), floor)} turns${depth > 0 ? ` <span class="ui-faint">(+${depth} for depth)</span>` : ''}</dd>
          <dt>Recalls to</dt><dd>${destination}</dd>
          <dt>Ranks learned</dt><dd class="ui-num">${getTotalRuneMasteryPoints(player.runeMastery)} / ${RUNE_TOTAL_POINTS_CAP}</dd>
        </dl>
        <div class="ui-note">Charges refill free at ${escapeHtml(branding.runeSmithName)}.</div>
      </div>`;
  }
}
