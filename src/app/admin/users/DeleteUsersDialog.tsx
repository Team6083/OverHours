"use client";
import { useTranslations } from "next-intl";

import { Badge, HStack, Text } from "@chakra-ui/react";
import { FactList } from "@team6083/ui";

import GenericClipboard from "@/components/common/Clipboard";
import DeleteDialog, { type DeleteDialogControls } from "@/components/common/DeleteDialog";
import { UserDTO } from "@/lib/data/user-dto";
import { handleDeleteUsers } from "./actions";

/** Asks before deleting users: the facts of one user, or a badge per user. */
export default function DeleteUsersDialog(props: DeleteDialogControls & {
  users: Pick<UserDTO, "id" | "name" | "email">[];
}) {
  const { users, ...controls } = props;
  const t = useTranslations("DeleteDialog");

  return <DeleteDialog
    {...controls}
    message={t("users.message", { count: users.length })}
    onDelete={() => handleDeleteUsers(users.map(user => user.id))}
  >
    {users.length === 1 ? (
      <FactList alignItems="start" items={[
        { label: t("facts.userId"), value: <GenericClipboard wordBreak="break-all" value={users[0].id} /> },
        { label: t("facts.name"), value: users[0].name },
        { label: t("facts.email"), value: users[0].email },
      ]} />
    ) : <>
      <HStack flexWrap="wrap" gap={2}>
        {users.map(user => <Badge key={user.id} colorPalette="brand">{user.name}</Badge>)}
      </HStack>
      <Text color="fg.muted">{t("users.selected", { count: users.length })}</Text>
    </>}
  </DeleteDialog>;
}
