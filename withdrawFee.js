const { Connection, PublicKey, Keypair, Transaction } = require("@solana/web3.js");
const {
  createAssociatedTokenAccountIdempotent,
  getTransferFeeAmount,
  unpackAccount,
  TOKEN_2022_PROGRAM_ID,
  withdrawWithheldTokensFromAccounts,
  getAssociatedTokenAddressSync,
  createTransferCheckedInstruction,
} = require("@solana/spl-token");
const { Program, AnchorProvider, Wallet } = require("@coral-xyz/anchor");
const bs58 = require("bs58");
const dotenv = require("dotenv");
const { idl } = require("./universe.js");

dotenv.config();

// Initialize connection to Solana
const connection = new Connection(
  process.env.RPC_URL || "https://api.devnet.solana.com",
  "confirmed"
);

// Load wallet from private key in .env
if (!process.env.CREATOR_PRIVATE_KEY) {
  throw new Error("CREATOR_PRIVATE_KEY is not defined in .env file");
}
const payer = Keypair.fromSecretKey(
  bs58.default.decode(process.env.CREATOR_PRIVATE_KEY)
);

// Configuration
const MINT_ADDRESS = process.env.TOKEN_MINT_ADDRESS;
const FEE_COLLECTION_WALLET = payer.publicKey.toBase58();

console.log("MINT_ADDRESS:", MINT_ADDRESS);
console.log("FEE_COLLECTION_WALLET:", FEE_COLLECTION_WALLET);

async function deposit(amount) {
  // Initialize connection
  const connection = new Connection(process.env.RPC_URL, {
    commitment: "confirmed",
    confirmTransactionInitialTimeout: 60000,
  });

  // Create user wallet from private key
  const creatorKeypair = Keypair.fromSecretKey(
    bs58.decode(process.env.CREATOR_PRIVATE_KEY)
  );
  console.log("Creator public key:", creatorKeypair.publicKey.toString());

  // Create provider
  const provider = new AnchorProvider(connection, new Wallet(creatorKeypair), {
    commitment: "confirmed",
  });

  // Initialize program
  const program = new Program(idl, provider);

  // Get token mint
  const tokenMint = new PublicKey(process.env.TOKEN_MINT_ADDRESS);

  // Derive pool authority PDA
  const [poolAuthority] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool_auth"), tokenMint.toBuffer()],
    program.programId
  );

  // Get user's token account
  const userTokenAccount = getAssociatedTokenAddressSync(
    tokenMint,
    creatorKeypair.publicKey,
    false, // allowOwnerOffCurve
    TOKEN_2022_PROGRAM_ID
  );

  // Get pool's token account
  const poolTokenAccount = getAssociatedTokenAddressSync(
    tokenMint,
    poolAuthority,
    true, // allowOwnerOffCurve - true for PDA
    TOKEN_2022_PROGRAM_ID
  );

  console.log("User Token Account:", userTokenAccount.toString());
  console.log("Pool Token Account:", poolTokenAccount.toString());

}

async function withdrawFees(connection, payer, mint, destinationAccount) {
  try {
    console.log("\nCollecting fees...");
    // Get all accounts that hold the token
    const accounts = await connection.getProgramAccounts(
      TOKEN_2022_PROGRAM_ID,
      {
        commitment: "confirmed",
        filters: [
          {
            memcmp: {
              offset: 0,
              bytes: mint.toString(),
            },
          },
        ],
      }
    );

    // Filter accounts with fees to withdraw
    const accountsWithFees = accounts
      .map((account) => {
        const unpacked = unpackAccount(
          account.pubkey,
          account.account,
          TOKEN_2022_PROGRAM_ID
        );
        const feeAmount = getTransferFeeAmount(unpacked);
        return {
          pubkey: account.pubkey,
          hasFees: feeAmount !== null && feeAmount.withheldAmount > BigInt(0),
        };
      })
      .filter((account) => account.hasFees)
      .map((account) => account.pubkey);

    if (accountsWithFees.length === 0) {
      console.log("No fees to withdraw");
      return null;
    }

    const withdrawTx = await withdrawWithheldTokensFromAccounts(
      connection,
      payer,
      mint,
      destinationAccount,
      payer,
      [],
      accountsWithFees
    );

    return withdrawTx;
  } catch (error) {
    console.error("Error withdrawing fees:", error);
    throw error;
  }
}

// Export the function
module.exports = {
  withdrawFeesAndDeposit: async function withdrawFeesAndDeposit() {
    try {
      if (!MINT_ADDRESS || !FEE_COLLECTION_WALLET) {
        throw new Error(
          "MINT_ADDRESS or FEE_COLLECTION_WALLET is not defined in .env file"
        );
      }

      const mint = new PublicKey(MINT_ADDRESS);
      const feeCollectionWallet = new PublicKey(FEE_COLLECTION_WALLET);

      // Get or create fee collection account
      const feeCollectionAccount = await createAssociatedTokenAccountIdempotent(
        connection,
        payer,
        mint,
        feeCollectionWallet,
        {},
        TOKEN_2022_PROGRAM_ID
      );

      // Get balance before withdrawal
      const balanceBefore = await connection.getTokenAccountBalance(
        feeCollectionAccount
      );
      const beforeAmount = balanceBefore.value.uiAmount || 0;

      // Withdraw fees
      const withdrawTx = await withdrawFees(
        connection,
        payer,
        mint,
        feeCollectionAccount
      );

      if (withdrawTx) {
        console.log("Fees withdrawn successfully!");

        // Get new balance after withdrawal
        const balanceAfter = await connection.getTokenAccountBalance(
          feeCollectionAccount
        );
        const afterAmount = balanceAfter.value.uiAmount || 0;

        // Calculate the withdrawn amount
        const withdrawnAmount = afterAmount - beforeAmount;

        if (withdrawnAmount > 0) {
          // Calculate 75% of the withdrawn amount
          const amountToDeposit = withdrawnAmount * 0.75;
          console.log(`Withdrawn amount: ${withdrawnAmount}`);
          console.log(`Depositing 75%: ${amountToDeposit}`);

          // Deposit 75% of the withdrawn amount
          await deposit(amountToDeposit);
        } else {
          console.log("No new fees were withdrawn to deposit");
        }
      }
    } catch (error) {
      console.error("Error in withdraw and deposit routine:", error);
    }
  }
};
