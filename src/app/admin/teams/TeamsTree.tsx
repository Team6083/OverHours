"use client";

import { useParams, useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { Badge, Button, ButtonGroup, Card, createTreeCollection, HStack, IconButton, Text, TreeView, useTreeView, useTreeViewContext } from "@chakra-ui/react";
import { toaster, useAppOutdated } from "@team6083/ui";
import { LuPlus, LuSquareMinus, LuSquarePlus, LuUsers } from "react-icons/lu";

import type { TeamDTO } from "@/lib/data/team-dto";
import { buildTeamTree, getTeamAncestors, type TeamTreeNode } from "@/lib/team-tree";
import { createTeamAction } from "./actions";

type Node = TeamTreeNode<TeamDTO>;

function useCreateTeam() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const outdated = useAppOutdated();

  const create = async (parentTeamId?: string) => {
    setLoading(true);
    try {
      const result = await createTeamAction("New Team", parentTeamId);
      if (result.error) {
        toaster.error({ title: result.error });
      } else if (result.id) {
        router.push(`/admin/teams/${result.id}`);
      }
    } finally {
      setLoading(false);
    }
  };

  return { create, loading, outdated };
}

export function CreateTeamButton() {
  const { create, loading, outdated } = useCreateTeam();
  return <Button loading={loading} disabled={outdated} onClick={() => create()}>
    <LuPlus /> Create team
  </Button>;
}

function TreeToolbar() {
  const tree = useTreeViewContext();
  const { create, loading, outdated } = useCreateTeam();

  const branches = tree.collection.getBranchValues();
  const isAllExpanded = branches.length > 0 && branches.every(value => tree.expandedValue.includes(value));

  return (
    <ButtonGroup size="2xs" variant="outline">
      {branches.length > 0 && (isAllExpanded
        ? <Button onClick={() => tree.collapse()}>Collapse all</Button>
        : <Button onClick={() => tree.expand()}>Expand all</Button>)}
      <IconButton aria-label="Create top-level team" loading={loading} disabled={outdated} onClick={() => create()}>
        <LuPlus />
      </IconButton>
    </ButtonGroup>
  );
}

function AddSubTeamButton(props: { node: Node }) {
  const tree = useTreeViewContext();
  const { create, loading, outdated } = useCreateTeam();

  return (
    <IconButton
      size="2xs"
      variant="ghost"
      aria-label={`Add sub-team to ${props.node.name}`}
      loading={loading}
      disabled={outdated}
      css={{
        opacity: 0,
        // Its parent is the row itself (the item or branch control), so a parent row never shows it for a child
        "&:focus-visible, [data-part]:is(:hover, :focus-visible, [data-selected]) > &": { opacity: 1 },
        "@media (hover: none)": { opacity: 1 },
      }}
      onClick={(e) => {
        e.stopPropagation();
        tree.expand([props.node.id]);
        create(props.node.id);
      }}
    >
      <LuPlus />
    </IconButton>
  );
}

export default function TeamsTree(props: { teams: TeamDTO[] }) {
  const { teams } = props;
  const router = useRouter();
  const params = useParams<{ id?: string }>();
  const selectedId = params.id;

  const collection = useMemo(() => createTreeCollection<Node>({
    nodeToValue: (node) => node.id,
    nodeToString: (node) => node.name,
    rootNode: {
      id: "ROOT",
      name: "",
      localizedNames: {},
      memberCount: 0,
      autoJoinRoles: [], skipDraws: false,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      children: buildTeamTree(teams),
    },
  }), [teams]);

  // Open the path to the selected team, so it is visible after navigating to it
  const defaultExpandedValue = useMemo(
    () => selectedId ? getTeamAncestors(teams, selectedId).map(team => team.id) : [],
    [teams, selectedId],
  );

  const store = useTreeView({
    collection,
    defaultExpandedValue,
    selectedValue: selectedId ? [selectedId] : [],
    onSelectionChange: (details) => {
      const id = details.selectedValue[0];
      if (id && id !== selectedId) {
        router.push(`/admin/teams/${id}`);
      }
    },
  });

  // A long name is cut off with an ellipsis (full name on hover), so the count badge stays beside it
  const label = (node: Node) => <HStack gap="1" minW="0">
    <Text as="span" truncate title={node.name}>{node.name}</Text>
    {node.memberCount > 0 && <Badge size="xs" variant="surface" flexShrink="0">{node.memberCount}</Badge>}
  </HStack>;

  return <TreeView.RootProvider value={store} size="md">
    {/* The provider wraps the card so the label in its header belongs to the tree */}
    <Card.Root>
      <Card.Header>
        <HStack justify="space-between">
          <Card.Title asChild><TreeView.Label>Teams</TreeView.Label></Card.Title>
          <TreeToolbar />
        </HStack>
      </Card.Header>
      <Card.Body>
        <TreeView.Tree>
          <TreeView.Node<Node>
            indentGuide={<TreeView.BranchIndentGuide />}
            render={({ node, nodeState }) =>
              nodeState.isBranch ? (
                <TreeView.BranchControl>
                  {nodeState.expanded ? <LuSquareMinus /> : <LuSquarePlus />}
                  <TreeView.BranchText flex="1" minW="0">{label(node)}</TreeView.BranchText>
                  <AddSubTeamButton node={node} />
                </TreeView.BranchControl>
              ) : (
                <TreeView.Item>
                  <LuUsers />
                  <TreeView.ItemText flex="1" minW="0">{label(node)}</TreeView.ItemText>
                  <AddSubTeamButton node={node} />
                </TreeView.Item>
              )
            }
          />
        </TreeView.Tree>
      </Card.Body>
    </Card.Root>
  </TreeView.RootProvider>;
}
