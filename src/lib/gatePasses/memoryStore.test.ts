import { MemoryGatePassStore } from "./memoryStore";
import { runStoreContract } from "./storeContract";

runStoreContract("in memory", () => new MemoryGatePassStore());
