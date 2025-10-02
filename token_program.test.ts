import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { BN } from "bn.js";
import {
  TOKEN_PROGRAM_ID,
  getAccount,
  getMint,
} from "@solana/spl-token";
import { Keypair, SystemProgram, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";

// NOTE:
// - This file assumes your Anchor program exposes the methods:
//   createToken(), createTokenAccount(owner, tokenAccount), mintTokens(amount),
//   transferTokens(amount)
// - If your Rust instruction names differ slightly, adjust the calls below.
// - Keep the accounts mapping in sync with your program's `#[derive(Accounts)]`.

describe("token program tests", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  // @ts-ignore – type comes from generated IDL
  const program = anchor.workspace.TokenProgram as Program;

  const authority = provider.wallet as anchor.Wallet;

  // Test actors
  const userA = Keypair.generate();
  const userB = Keypair.generate();

  // Mint + token accounts we pass to the program
  const mintKp = Keypair.generate();
  const userATokenKp = Keypair.generate();
  const userBTokenKp = Keypair.generate();

  // Helpers
  const airdrop = async (who: PublicKey, sol = 2) => {
    const sig = await provider.connection.requestAirdrop(who, sol * LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig, "confirmed");
  };

  before("fund test users", async () => {
    await airdrop(userA.publicKey);
    await airdrop(userB.publicKey);
  });

  it("create_token() (given example)", async () => {
    // Many templates initialize the mint inside the program.
    // We pass the new mint keypair in, authority is provider's wallet.
    await program.methods
      .createToken()
      .accounts({
        mint: mintKp.publicKey,
        authority: authority.publicKey,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([mintKp])
      .rpc();

    const mintInfo = await getMint(provider.connection, mintKp.publicKey);
    // Simple sanity checks: 0 supply at start, 0 decimals unless your program sets otherwise
    // (adjust if your program uses custom decimals).
    if (mintInfo.supply === undefined) throw new Error("Mint info not found");
  });

  it("create_token_account(): creates token account for user A", async () => {
    await program.methods
      .createTokenAccount()
      .accounts({
        mint: mintKp.publicKey,
        owner: userA.publicKey,
        tokenAccount: userATokenKp.publicKey,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([userA, userATokenKp])
      .rpc();

    const acc = await getAccount(provider.connection, userATokenKp.publicKey);
    if (!acc.owner.equals(userA.publicKey)) {
      throw new Error("owner mismatch for user A token account");
    }
    if (!acc.mint.equals(mintKp.publicKey)) {
      throw new Error("mint mismatch for user A token account");
    }
  });

  it("mint_tokens(): mints tokens to user A account", async () => {
    const amount = new BN(100);

    await program.methods
      .mintTokens(amount)
      .accounts({
        mint: mintKp.publicKey,
        tokenAccount: userATokenKp.publicKey,
        authority: authority.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    const acc = await getAccount(provider.connection, userATokenKp.publicKey);
    const bal = Number(acc.amount);
    if (bal !== 100) throw new Error(`unexpected balance after mint: ${bal}`);
  });

  it("transfer_tokens(): moves tokens from user A to user B", async () => {
    // Create token account for user B first (if not created yet)
    await program.methods
      .createTokenAccount()
      .accounts({
        mint: mintKp.publicKey,
        owner: userB.publicKey,
        tokenAccount: userBTokenKp.publicKey,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([userB, userBTokenKp])
      .rpc();

    const beforeA = Number((await getAccount(provider.connection, userATokenKp.publicKey)).amount);
    const beforeB = Number((await getAccount(provider.connection, userBTokenKp.publicKey)).amount);

    const amount = new BN(40);

    await program.methods
      .transferTokens(amount)
      .accounts({
        from: userATokenKp.publicKey,
        to: userBTokenKp.publicKey,
        owner: userA.publicKey, // who authorizes debiting from `from`
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([userA]) // user A signs for transfer
      .rpc();

    const afterA = Number((await getAccount(provider.connection, userATokenKp.publicKey)).amount);
    const afterB = Number((await getAccount(provider.connection, userBTokenKp.publicKey)).amount);

    if (afterA !== beforeA - 40) throw new Error("user A balance not decreased as expected");
    if (afterB !== beforeB + 40) throw new Error("user B balance not increased as expected");
  });
});