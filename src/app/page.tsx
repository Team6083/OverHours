import { revalidatePath } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { Badge, Box, Card, ClientOnly, Grid, GridItem, HStack, Icon, Separator, SimpleGrid, Spinner, Stack, Tag, Text, VStack } from "@chakra-ui/react";
import { TitleBar } from "@team6083/ui";
import { LuHouse, LuTimer, LuTrophy } from "react-icons/lu";

import { auth, Role } from "@/auth";
import LastUpdatedText from "@/components/common/LastUpdatedText";
import RankingBadge from "@/components/ranking/RankingBadge";
import UserAvatar from "@/components/user/UserAvatar";
import { getDayBoard, getToday } from "@/lib/data/attendance-dto";
import { getAllTimeLeaderboard, getAllTimeTotals } from "@/lib/data/leaderboard-dto";
import { getActiveStatRangesForPicker } from "@/lib/data/statrange-dto";
import { getTeamsForUser } from "@/lib/data/team-dto";
import {
  adminClockOut, adminLockLog, deleteTimeLogs, getAllCurrentlyInTimelogDTOs, getUserLastLogDTO, TimeLogDTO,
} from "@/lib/data/timelog-dto";
import { getAllUserAvatars, getAllUserDTOs, getAllUserNames, getUserDTO, UserDTO } from "@/lib/data/user-dto";
import { teamDisplayName } from "@/lib/team-names";
import { formatDuration } from "@/lib/util";
import ClockInOutButton from "./_components/ClockInOutButton";
import ClockStatus from "./_components/ClockStatus";
import ClockUserInPopover from "./_components/ClockUserInPopover";
import {
  CurrentlyClockedInContent, CurrentlyClockedInCountBadge, CurrentlyClockedInNoData,
  CurrentlyClockedInPaginationControls, CurrentlyClockedInProvider, CurrentlyClockedInSearchInput,
  CurrentlyClockedInTable
} from "./_components/CurrentlyClockedIn";
import LabRefresh from "./_components/LabRefresh";
import LeaderboardCard from "./_components/LeaderboardCard";
import LeaderboardTabPanel from "./_components/LeaderboardTabPanel";
import RefreshButton from "./_components/RefreshButton";
import SwipeTabs from "./_components/SwipeTabs";
import TodayLab from "./_components/TodayLab";
import UserStats from "./_components/UserStats";
import DayAttendanceSection, { DayAttendanceProvider, DayAttendanceStrip } from "./attendance/DayAttendanceSection";
import HomePageSkeleton from "./home-skeleton";

type UserInfo = {
  id: string;
  name: string;
  image?: string;
  teams: { id: string; name: string }[];

  lastLog?: TimeLogDTO;
  totalTimeSec: number;
  ranking?: number;
}

export default async function Home() {
  const t = await getTranslations("HomePage");

  const session = await auth();

  // Attendance for today, only for signed-in users. It is optional, so a failure leaves the section out
  // instead of breaking the home page, and it loads alongside the other queries.
  const today = getToday();
  const todayBoardPromise = session?.user.id
    ? getDayBoard(today).catch((error) => {
      console.error("Failed to load today's attendance", error);
      return undefined;
    })
    : Promise.resolve(undefined);
  // The leaderboard's range picker; loads alongside the other queries and is empty if it fails.
  const statRangesPromise = getActiveStatRangesForPicker();
  const isAdmin = session?.user.role === Role.ADMIN;

  // Get All User Names
  const allUserNames = await getAllUserNames();
  const userNameMap = Object.fromEntries(allUserNames.map(user => [user.id, user.name]));

  // Get All User Avatars
  const allUserAvatars = await getAllUserAvatars();
  const userAvatarMap = Object.fromEntries(allUserAvatars.map(user => [user.id, user.image]));

  // Get All Users Total Time, for the all-time leaderboard (without users inactive for too long)
  const [allUsersTotalTimeSec, rankings] = await Promise.all([getAllTimeTotals(), getAllTimeLeaderboard()]);
  const statRanges = await statRangesPromise;

  // Get Current User Info
  let userInfo: UserInfo | undefined = undefined;
  if (session?.user.id) {
    const userId = session.user.id;
    const user = await getUserDTO(userId);

    if (user) {
      const [userTeams, locale] = await Promise.all([getTeamsForUser(userId), getLocale()]);
      const userLastLog = await getUserLastLogDTO(userId);
      const rankingIndex = rankings.findIndex(r => r.id === userId);

      userInfo = {
        id: user.id,
        name: user.name,
        image: user.image || undefined,
        teams: (userTeams ?? []).map(team => ({ id: team.id, name: teamDisplayName(team, locale) })),

        lastLog: userLastLog || undefined,
        totalTimeSec: allUsersTotalTimeSec[user.id] || 0,
        ranking: rankingIndex >= 0 ? rankingIndex + 1 : undefined,
      };
    }
  }

  const todayBoard = await todayBoardPromise;

  // Get Currently In Logs
  const currentlyInLogs = (await getAllCurrentlyInTimelogDTOs()).map(log => ({
    id: log.id,
    user: {
      id: log.userId,
      name: userNameMap[log.userId],
      image: userAvatarMap[log.userId],
    },
    inTime: log.inTime,
  }));

  // Get all users for admin clock-in
  const allUsers = isAdmin ? await getAllUserDTOs() : undefined;
  const canClockInUsers = allUsers ? allUsers.filter(user => !currentlyInLogs.find(log => log.user.id === user.id)) : [];

  // One provider for both layouts, so they share the selected day and a single dialog.
  const lab = session?.user.id && <TodayLab date={today} viewer={session.user.id} admin={isAdmin} names={currentlyInLogs.map(log => log.user.name)} />;
  const withAttendance = (node: React.ReactNode) => todayBoard
    ? <DayAttendanceProvider initialDay={todayBoard} today={today}>{node}</DayAttendanceProvider>
    : node;

  return (<Suspense fallback={<HomePageSkeleton />}>
    {session?.user.id && <LabRefresh />}
    {withAttendance(<CurrentlyClockedInProvider
      logs={currentlyInLogs}
      handleClockout={async (id: string) => {
        "use server";
        await adminClockOut(id);
        revalidatePath("/");
      }}
      handleLock={async (id: string) => {
        "use server";
        await adminLockLog(id);
        revalidatePath("/");
      }}
      handleRemove={async (ids: string[]) => {
        "use server";
        await deleteTimeLogs(ids);
        revalidatePath("/");
      }}
    >

      {/* For large screens */}
      <SimpleGrid columns={{ base: 1, md: 5 }} gapX={8} gapY={4} hideBelow="md">

        {/* Left column */}
        <GridItem colSpan={{ base: 1, md: 2 }}>
          <VStack gap={4}>

            {/* User Info Card */}
            {userInfo && (
              <Card.Root w="full" size="sm">
                <Card.Body>
                  <HStack w="full" justify="flex-end" mb={2}>
                    <ClockStatus lastLog={userInfo.lastLog} />
                  </HStack>

                  <VStack textAlign="center" gap={4}>
                    <HStack gap={4}>
                      <UserAvatar
                        name={userInfo.name ?? ""}
                        image={userInfo.image}
                        size={userInfo.teams && userInfo.teams.length > 0 ? { base: "sm", md: "xl" } : "xs"}
                        rank={userInfo.ranking}
                      />

                      <Stack gap={1}>
                        <Text fontWeight="medium" fontSize="lg">{userInfo.name}</Text>
                        {userInfo.teams && userInfo.teams.length > 0 && (
                          <HStack gap={1} justifyContent="center" alignContent="center" flexWrap="wrap">
                            {userInfo.teams.map((team) => (
                              <Tag.Root key={team.id} variant="surface">
                                <Tag.Label>{team.name}</Tag.Label>
                              </Tag.Root>
                            ))}
                          </HStack>
                        )}
                      </Stack>
                    </HStack>

                    <UserStats
                      totalTimeSec={userInfo.totalTimeSec}
                      ranking={userInfo.ranking}
                      orientation="horizontal"
                      gap={2}
                    />
                  </VStack>
                </Card.Body>
                <Card.Footer>
                  <ClockInOutButton userId={userInfo.id} isClockedIn={userInfo.lastLog?.status === "CURRENTLY_IN"} />
                </Card.Footer>
              </Card.Root>
            )}

            {/* Leaderboard Card */}
            <LeaderboardCard initialRankings={rankings} statRanges={statRanges} />

          </VStack>
        </GridItem>

        {/* Right column */}
        <GridItem colSpan={{ base: 1, md: 3 }}>
          {lab}
          {/* Attendance of the day */}
          {todayBoard && (<>
            <DayAttendanceSection />
            <Separator my={4} />
          </>)}

          {/* Currently Clocked In Users */}
          <CurrentlyClockedIn hasUser={!!userInfo} isAdmin={isAdmin} canClockInUsers={canClockInUsers} />
        </GridItem>
      </SimpleGrid>

      {/* For small screens */}
      <SwipeTabs hideFrom="md" tabs={[
        {
          value: "main",
          label: <><LuHouse />{t("tabs.home")}</>,
          content: <>
            {userInfo && (<>
              <VStack align="stretch" gap={4} mb={3} pt={3}>
                {/* The top three's ring sticks out 5px, so they get 5px more */}
                <HStack gap={6} pl={userInfo.ranking && userInfo.ranking <= 3 ? "9px" : "4px"}>
                  <UserAvatar name={userInfo.name ?? ""} image={userInfo.image} size="xl" rank={userInfo.ranking} haloWidth={3.5} />

                  {/* Two columns, so the team tags line up with the total time below them */}
                  <Grid templateColumns="auto 1fr" columnGap={4} rowGap={1} alignItems="center" flex={1} minW={0}>
                    <Text fontWeight="medium" mt="-1">{userInfo.name}</Text>
                    <HStack gap={2} mt="-1" flexWrap="wrap">
                      {userInfo.teams.map((team) => (
                        <Tag.Root key={team.id} size="sm" variant="surface">
                          <Tag.Label>{team.name}</Tag.Label>
                        </Tag.Root>
                      ))}
                    </HStack>

                    <HStack gap={2} fontSize="sm" fontWeight="medium" lineHeight="1" title={t("userCard.ranking")}>
                      <Icon color="fg.muted"><LuTrophy /></Icon>
                      {userInfo.ranking ? <RankingBadge ranking={userInfo.ranking} /> : <Badge colorPalette="red">N/A</Badge>}
                    </HStack>
                    <HStack gap={2} fontSize="sm" fontWeight="medium" lineHeight="1" title={t("userCard.totalTime")}>
                      <Icon color="fg.muted"><LuTimer /></Icon>
                      {formatDuration(userInfo.totalTimeSec)}
                    </HStack>
                  </Grid>
                </HStack>

                <ClockInOutButton
                  userId={userInfo.id} isClockedIn={userInfo.lastLog?.status === "CURRENTLY_IN"}
                  lastLog={userInfo.lastLog} showStatus size="sm" variant="subtle" fontSize="sm"
                />
              </VStack>
              <Separator mb={3} />
              {lab}
              {todayBoard && <><Box mb={3}><DayAttendanceStrip /></Box><Separator mb={3} /></>}
            </>)}

            <CurrentlyClockedIn hasUser={!!userInfo} isAdmin={isAdmin} canClockInUsers={canClockInUsers} />
          </>,
        },
        {
          value: "leaderboard",
          label: <><LuTrophy />{t("tabs.leaderboard")}</>,
          content: <LeaderboardTabPanel initialRankings={rankings} statRanges={statRanges} />,
        },
      ]} />

    </CurrentlyClockedInProvider>)}
  </Suspense>);
}

async function CurrentlyClockedIn(props: {
  hasUser?: boolean;
  isAdmin?: boolean;
  canClockInUsers?: UserDTO[];
}) {
  const { hasUser, isAdmin, canClockInUsers } = props;
  const t = await getTranslations("HomePage");

  return (<Stack gap={2}>
    <Stack gap={1}>
      <TitleBar
        title={t("headings.currentlyIn")}
        keepAfterInline={true}
        after={<>
          <CurrentlyClockedInCountBadge />
          <Box hideBelow="md"><RefreshButton /></Box>
        </>}
        end={<HStack gap={1}>
          {/* On a phone the update time sits with the refresh button on the right, so the title keeps its line */}
          <HStack gap={0} hideFrom="md">
            <LastUpdatedText compact fontSize="xs" color="fg.muted" date={(() => new Date())()} />
            <RefreshButton />
          </HStack>
          {isAdmin && canClockInUsers ? <ClockUserInPopover
            buttonProps={{ size: "xs", variant: "ghost" }}
            users={canClockInUsers}
          /> : null}
        </HStack>}
      />

      <Box textAlign="right" hideBelow="md">
        <LastUpdatedText fontSize="xs" color="fg.muted" date={(() => new Date())()} />
      </Box>
    </Stack>

    <CurrentlyClockedInContent>
      <ClientOnly fallback={<Spinner size="lg" />}>
        <CurrentlyClockedInSearchInput mb={2} placeholder={"Search..."} />

        <CurrentlyClockedInTable showAdminActions={isAdmin} showUserAvatar={hasUser} />

        <CurrentlyClockedInPaginationControls hideWhenZeroCount />
      </ClientOnly>
    </CurrentlyClockedInContent>

    <CurrentlyClockedInNoData hasUser={hasUser} />
  </Stack>);
}
