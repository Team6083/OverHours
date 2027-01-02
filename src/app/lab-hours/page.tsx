import LabHours, { type Params } from "./LabHours";

export default function Page({ searchParams }: { searchParams: Promise<Params> }) {
  return <LabHours searchParams={searchParams} />;
}
