// A practice run's other accounts (WalletPage): who they belong to is made up, and nothing is sent.

import { PERSONAS } from "@/lib/mock-content";
import type { OtherAccount } from "./OtherAccounts";

const WALLETS = ["7vKmQd4sXn2TzPbWg8RfLcY5uHjE3aVt6MoNqBwCsD9k", "3hTzRfNwX8pLmKcQ5vYgB7jUeS2dAa4nHoVbWtMrEx6C"];

export const SAMPLE_ACCOUNTS: readonly OtherAccount[] = PERSONAS.slice(0, 2).map(({ username, displayName, avatarUrl }, i) => ({ username, displayName, avatarUrl, wallet: WALLETS[i] }));
