import { createContext, useContext, useState, type ReactNode } from "react";
import type { AnimalId, ChallengeId, ChildProfile, DigitSample, GameSession } from "../types/game";

type GameContextValue = GameSession & {
  setChild: (child: ChildProfile) => void;
  setAnimal: (animal: AnimalId) => void;
  setChallenge: (challenge: ChallengeId) => void;
  addSample: (sample: DigitSample) => void;
};

const GameContext = createContext<GameContextValue | null>(null);

export function GameProvider({ children }: { children: ReactNode }) {
  const [child, setChild] = useState<ChildProfile | null>(null);
  const [animal, setAnimal] = useState<AnimalId>("bear");
  const [challenge, setChallenge] = useState<ChallengeId>("normal");
  const [samples, setSamples] = useState<DigitSample[]>([]);
  // Random, anonymous, per play session. Not derived from the nickname and never persisted.
  const [writerId] = useState(() => crypto.randomUUID());
  return (
    <GameContext.Provider value={{ child, animal, challenge, samples, writerId, setChild, setAnimal, setChallenge, addSample: (sample) => setSamples((current) => [sample, ...current]) }}>
      {children}
    </GameContext.Provider>
  );
}

export function useGame() {
  const value = useContext(GameContext);
  if (!value) throw new Error("useGame must be used inside GameProvider");
  return value;
}
