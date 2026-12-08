import ClientPatternDefs from "@/components/ClientPatternDefs";
import PatternDefs from "@/components/PatternDefs";
import MainApp from "@/components/MainApp";

export default function Home() {
  return (
    <>
      {process.env.NEXT_PUBLIC_GEOSTUDIO_STATIC === "1" ? <ClientPatternDefs /> : <PatternDefs />}
      <MainApp />
    </>
  );
}
