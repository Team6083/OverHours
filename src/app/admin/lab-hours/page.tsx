import LabHours, { type Params } from "../../lab-hours/LabHours";

export default function Page({ searchParams }: { searchParams: Promise<Params> }) {
  return <LabHours searchParams={searchParams} manage />;
}
