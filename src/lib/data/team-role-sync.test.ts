import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// The transaction client; the global client only has `$transaction`, so reading or writing outside it fails
const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), update: vi.fn() },
  team: { findMany: vi.fn() },
}));
const globalMock = vi.hoisted(() => ({ $transaction: vi.fn() }));
vi.mock("../prisma", () => ({ default: globalMock }));

import { syncUserRoleTeams } from "./team-role-sync";

const conflict = () => Object.assign(new Error("Write conflict"), { code: "P2034" });

beforeEach(() => {
  vi.clearAllMocks();
  globalMock.$transaction.mockImplementation((fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock));
  prismaMock.team.findMany.mockResolvedValue([
    { id: "ce", autoJoinRoles: ["frc-ce"] },
    { id: "pm", autoJoinRoles: ["frc-pm"] },
  ]);
});

describe("syncUserRoleTeams", () => {
  it("joins matching teams and leaves role teams in one write", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ teamIds: ["pm", "manual"], roleTeamIds: ["pm"] });

    await syncUserRoleTeams("u1", ["frc-ce"]);

    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: {
        roleTeamIds: ["ce"],
        teams: { connect: [{ id: "ce" }], disconnect: [{ id: "pm" }] },
      },
    });
  });

  it("writes nothing when memberships already match", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ teamIds: ["ce"], roleTeamIds: ["ce"] });

    await syncUserRoleTeams("u1", ["frc-ce"]);

    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it("cleans up a stale role team id without touching memberships", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ teamIds: [], roleTeamIds: ["ce"] });

    await syncUserRoleTeams("u1", []);

    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { roleTeamIds: [], teams: { connect: [], disconnect: [] } },
    });
  });

  it("does nothing for a deleted user", async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);

    await syncUserRoleTeams("u1", ["frc-ce"]);

    expect(prismaMock.team.findMany).not.toHaveBeenCalled();
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it("reads and writes in one transaction", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ teamIds: [], roleTeamIds: [] });

    await syncUserRoleTeams("u1", ["frc-ce"]);

    expect(globalMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.user.update).toHaveBeenCalledTimes(1);
  });

  it("plans again from fresh data after a write conflict", async () => {
    // First attempt read before an admin removed the user from "ce"; the retry reads the removal
    prismaMock.user.findUnique
      .mockResolvedValueOnce({ teamIds: ["ce"], roleTeamIds: ["ce"] })
      .mockResolvedValueOnce({ teamIds: [], roleTeamIds: [] });
    prismaMock.team.findMany.mockResolvedValue([{ id: "ce", autoJoinRoles: ["frc-ce"] }, { id: "pm", autoJoinRoles: ["frc-pm"] }]);
    prismaMock.user.update.mockRejectedValueOnce(conflict());

    await syncUserRoleTeams("u1", ["frc-pm"]);

    expect(globalMock.$transaction).toHaveBeenCalledTimes(2);
    expect(prismaMock.user.update).toHaveBeenLastCalledWith({
      where: { id: "u1" },
      data: { roleTeamIds: ["pm"], teams: { connect: [{ id: "pm" }], disconnect: [] } },
    });
  });

  it("gives up after repeated conflicts", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ teamIds: [], roleTeamIds: [] });
    prismaMock.user.update.mockRejectedValue(conflict());

    await expect(syncUserRoleTeams("u1", ["frc-ce"])).rejects.toMatchObject({ code: "P2034" });
    expect(globalMock.$transaction).toHaveBeenCalledTimes(3);
  });

  it("does not retry other errors", async () => {
    prismaMock.user.findUnique.mockRejectedValue(new Error("boom"));

    await expect(syncUserRoleTeams("u1", ["frc-ce"])).rejects.toThrow("boom");
    expect(globalMock.$transaction).toHaveBeenCalledTimes(1);
  });
});
