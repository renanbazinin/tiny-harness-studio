import { useStudioState } from "./hooks/useStudioState";
import { MinimalView } from "./views/MinimalView";
import { NerdView } from "./views/NerdView";

export default function App() {
  const studio = useStudioState();
  return studio.uiMode === "minimal" ? (
    <MinimalView studio={studio} />
  ) : (
    <NerdView studio={studio} />
  );
}
