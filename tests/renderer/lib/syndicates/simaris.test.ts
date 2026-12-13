import { describe, expect, it } from "vitest";
import { findEnemyByType } from "../../../../src/lib/enemies/enemyInfo.js";
import { kahlStatus, simarisStatus } from "../../../../src/lib/syndicates/simaris.js";

const offer = {
  EnemyTypes: ["/Lotus/Types/Enemies/Infested/AiWeek/Quadrupeds/QuadrupedAvatar"],
  EnemyLocTag: "/Lotus/Language/Game/InfestedMeleeRunner",
  EnemyIcon: "/Lotus/Interface/Icons/Npcs/QuadrupedAvatar.png",
  ScansRequired: 2,
  RewardStoreItem: "/Lotus/StoreItems/Upgrades/Mods/FusionBundles/UncommonFusionBundle",
  RewardQuantity: 5,
  RewardStanding: 5000,
};

describe("simarisStatus", () => {
  it("distinguishes missing membership and daily pool from a spent pool", () => {
    expect(simarisStatus({ Affiliations: [] })).toEqual({
      joined: false,
      standing: 0,
      cap: 125_000,
      capReached: false,
      dailyRemaining: null,
      target: null,
    });
  });

  it("resolves the offered avatar through the Codex without claiming scan progress", () => {
    expect(
      simarisStatus(
        {
          Affiliations: [{ Tag: "LibrarySyndicate", Initiated: true, Standing: 13871 }],
          DailyAffiliationLibrary: 23500,
          LibraryAvailableDailyTaskInfo: offer,
        },
        findEnemyByType,
      ),
    ).toEqual({
      joined: true,
      standing: 13871,
      cap: 125_000,
      capReached: false,
      dailyRemaining: 23500,
      target: {
        enemyTypes: offer.EnemyTypes,
        enemyName: "Charger",
        iconPath: offer.EnemyIcon,
        scans: null,
        scansRequired: 2,
        accepted: false,
        rewardStanding: 5000,
        rewardStoreItem: offer.RewardStoreItem,
        rewardQuantity: 5,
      },
    });
  });

  it("prefers accepted progress and its own reward even when the enemy is unknown", () => {
    expect(
      simarisStatus(
        {
          LibraryAvailableDailyTaskInfo: offer,
          LibraryActiveDailyTaskInfo: {
            ...offer,
            EnemyTypes: ["/Lotus/Unknown"],
            Scans: 1,
            RewardStanding: 7500,
          },
        },
        findEnemyByType,
      ).target,
    ).toMatchObject({
      accepted: true,
      scans: 1,
      scansRequired: 2,
      rewardStanding: 7500,
      enemyName: null,
    });
  });

  it("tracks total standing independently of the daily limit", () => {
    expect(
      simarisStatus({
        Affiliations: [{ Tag: "LibrarySyndicate", Standing: 125_000 }],
        DailyAffiliationLibrary: 0,
      }),
    ).toMatchObject({ capReached: true, dailyRemaining: 0 });
  });

  it("falls back to the offer when active progress is invalid and leaves missing rewards unknown", () => {
    expect(
      simarisStatus({
        LibraryActiveDailyTaskInfo: { ScansRequired: 4, Scans: -1 },
        LibraryAvailableDailyTaskInfo: { ScansRequired: 2 },
      }).target,
    ).toMatchObject({ accepted: false, scans: null, rewardStanding: null });
  });
});

describe("kahlStatus", () => {
  it("requires a Kahl affiliation to start", () => {
    expect(kahlStatus({ DailyAffiliationKahl: 23500 })).toMatchObject({
      started: false,
      rank: null,
    });
  });

  it("reads milestone rank from Title", () => {
    expect(kahlStatus({ Affiliations: [{ Tag: "KahlSyndicate", Title: 3 }] })).toMatchObject({
      started: true,
      rank: 3,
    });
  });
});
