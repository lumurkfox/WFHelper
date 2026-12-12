import { afterEach, describe, expect, it } from "vitest";

import { FISSURE_PLANETS, nodeIsOnPlanet } from "../../config/shared/fissurePlanets";
import { getSpawnNodes } from "../../services/spawnNodes";
import {
  liveNodeName,
  loadRegionTranslation,
  nodeLabel,
  setLiveNodeNames,
} from "../../services/regionNames";
import { parseRaw } from "../../services/worldStateParser";

interface ParsedFissure {
  node: string;
  nodeId: string;
  missionType: string;
  tier: string;
}

function tauFissure(node: string, missionType: string) {
  const now = Date.now();
  return {
    _id: { $oid: `fissure-${node}` },
    Region: 27,
    Seed: 1,
    Activation: { $date: { $numberLong: String(now - 60_000) } },
    Expiry: { $date: { $numberLong: String(now + 3_600_000) } },
    Node: node,
    MissionType: missionType,
    Modifier: "VoidT6",
  };
}

function parseFissures(missions: unknown[]): ParsedFissure[] {
  const parsed = parseRaw({ ActiveMissions: missions } as Parameters<typeof parseRaw>[0]);
  return (parsed as unknown as { fissures: ParsedFissure[] }).fissures;
}

describe("live node names", () => {
  afterEach(() => {
    setLiveNodeNames({});
  });

  it("names a node the bundled table lacks in fissures and node labels", () => {
    expect(nodeLabel(loadRegionTranslation(), "TauNode156")).toBe("TauNode156");

    expect(setLiveNodeNames({ TauNode156: { name: "Basalt", systemName: "Perita" } })).toBe(1);

    expect(nodeLabel(loadRegionTranslation(), "TauNode156")).toBe("Basalt (Perita)");
    expect(parseFissures([tauFissure("TauNode156", "MT_CONVOY_DEFENSE")])).toEqual([
      expect.objectContaining({
        node: "Basalt, Perita",
        nodeId: "TauNode156",
        missionType: "Convoy Defense",
        tier: "Omnia",
      }),
    ]);
  });

  it("puts live-named Tau fissures on a planet the alert picker offers", () => {
    setLiveNodeNames({
      TauNode102: { name: "Assassination", systemName: "Fornax" },
      TauNode156: { name: "Basalt", systemName: "Perita" },
    });
    const [fornax, perita] = parseFissures([
      tauFissure("TauNode102", "MT_ASSASSINATION"),
      tauFissure("TauNode156", "MT_CONVOY_DEFENSE"),
    ]);

    expect(FISSURE_PLANETS).toContain("Fornax");
    expect(FISSURE_PLANETS).toContain("Perita");
    expect(nodeIsOnPlanet(fornax?.node ?? "", "Fornax")).toBe(true);
    expect(nodeIsOnPlanet(perita?.node ?? "", "Perita")).toBe(true);
    expect(nodeIsOnPlanet(perita?.node ?? "", "Fornax")).toBe(false);
  });

  it("puts bundled fissure nodes on their picker planet", () => {
    const [bundled] = parseFissures([tauFissure("SolNode1", "MT_CAPTURE")]);
    const planet = FISSURE_PLANETS.find((p) => nodeIsOnPlanet(bundled?.node ?? "", p));

    expect(planet).toBeDefined();
  });

  it("never overrides a node the bundled table already names", () => {
    const before = nodeLabel(loadRegionTranslation(), "SolNode1");
    const fissureBefore = parseFissures([tauFissure("SolNode1", "MT_CAPTURE")])[0]?.node;

    expect(setLiveNodeNames({ SolNode1: { name: "Live Rename", systemName: "Nowhere" } })).toBe(0);

    expect(liveNodeName("SolNode1")).toBeUndefined();
    expect(nodeLabel(loadRegionTranslation(), "SolNode1")).toBe(before);
    expect(parseFissures([tauFissure("SolNode1", "MT_CAPTURE")])[0]?.node).toBe(fissureBefore);
  });

  it("leaves the shared region table and spawn catalog untouched", () => {
    const regionCount = Object.keys(loadRegionTranslation().regions).length;

    setLiveNodeNames({ TauNode156: { name: "Basalt", systemName: "Perita" } });

    expect(Object.keys(loadRegionTranslation().regions)).toHaveLength(regionCount);
    expect(loadRegionTranslation().regions.TauNode156).toBeUndefined();
    expect(getSpawnNodes().some((node) => node.nodeId === "TauNode156")).toBe(false);
  });

  it("ignores entries without both names", () => {
    expect(
      setLiveNodeNames({
        TauNode999: { name: "", systemName: "Perita" },
        TauNode998: { name: "Half" },
      }),
    ).toBe(0);
    expect(liveNodeName("TauNode998")).toBeUndefined();
  });
});
