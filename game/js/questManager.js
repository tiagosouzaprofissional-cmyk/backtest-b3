export function createWorldState() {
  return {
    flags: {
      met_warden: false,
      beacon_lit: false,
    },
    inventory: {
      relic_shards: 0,
    },
    quests: {
      restore_beacon: {
        stage: "NOT_STARTED", // "NOT_STARTED" | "ACTIVE" | "COMPLETED"
        shardsRequired: 3,
      },
    },
  };
}

export function createQuestManager(state, events) {
  const quest = state.quests.restore_beacon;

  function talkToWarden() {
    state.flags.met_warden = true;
    if (quest.stage === "NOT_STARTED") {
      quest.stage = "ACTIVE";
      events.emit("quest:updated", { questId: "restore_beacon", stage: quest.stage });
    }
    return evaluateBeacon();
  }

  function collectShard(amount = 1) {
    if (amount <= 0) return;
    state.inventory.relic_shards += amount;
    events.emit("inventory:changed", { shards: state.inventory.relic_shards });
    evaluateBeacon();
  }

  function interactWithBeacon() {
    if (quest.stage === "NOT_STARTED") {
      quest.stage = "ACTIVE";
      events.emit("quest:updated", { questId: "restore_beacon", stage: quest.stage });
    }
    return evaluateBeacon();
  }

  function evaluateBeacon() {
    if (quest.stage === "COMPLETED") return "ALREADY_COMPLETE";
    if (state.inventory.relic_shards >= quest.shardsRequired) {
      state.inventory.relic_shards -= quest.shardsRequired;
      quest.stage = "COMPLETED";
      state.flags.beacon_lit = true;
      events.emit("quest:completed", { questId: "restore_beacon" });
      events.emit("inventory:changed", { shards: state.inventory.relic_shards });
      return "COMPLETED";
    }
    return "NEEDS_SHARDS";
  }

  function getStatusText() {
    if (quest.stage === "COMPLETED") {
      return "Beacon Lit (Complete)";
    }
    const prefix = quest.stage === "ACTIVE" ? "Light the Beacon" : "Explore Ruins";
    return `${prefix}: Shards ${state.inventory.relic_shards}/${quest.shardsRequired}`;
  }

  return { talkToWarden, collectShard, interactWithBeacon, evaluateBeacon, getStatusText };
}
