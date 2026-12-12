//! The chain under test and the plumbing every check uses: LiteSVM with the
//! committed program, the scenario's accounts, sending transactions, reading
//! accounts, events and token transfers back, and the comparison record.

use crate::idl::{Idl, defined};
use litesvm::LiteSVM;
use litesvm::types::{FailedTransactionMetadata, TransactionMetadata};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use solana_account::Account;
use solana_address::Address;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_instruction_error::InstructionError;
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;
use solana_transaction_error::TransactionError;
use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::str::FromStr;

pub const TOKEN_PROGRAM: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
pub const SYSTEM_PROGRAM: &str = "11111111111111111111111111111111";
pub const ATA_PROGRAM: &str = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
/// The owner pyth.rs requires of a PriceUpdateV2 (PYTH_RECEIVER_PROGRAM_ID).
pub const PYTH_RECEIVER: &str = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
pub const UPGRADEABLE_LOADER: &str = "BPFLoaderUpgradeab1e11111111111111111111111";
pub const COMPUTE_BUDGET: &str = "ComputeBudget111111111111111111111111111111";
/// sha256("account:PriceUpdateV2")[..8], as pyth.rs pins it.
pub const PRICE_UPDATE_V2_DISC: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

/// The clock at every market's creation; a step at the file's t runs at T0 + t.
pub const T0: i64 = 1_800_000_000;
/// The close lead book::closes_at gives a window of 10 hours or more.
pub const CLOSE_LEAD: i64 = 3_600;
/// A transfer straight into the vault, owed to nobody: the market close sweeps it.
pub const STRAY: u64 = 1_234_567;
/// Each key's starting USDC: $20 billion, past the file's largest total in.
pub const B0: u64 = 20_000_000_000_000_000;
pub const THRESHOLD_E18: &str = "150000000000000000000";
pub const ENTRY_E18: &str = "140000000000000000000";
pub const FEED: [u8; 32] = [7; 32];
/// As tests/thesis-book.test.ts sets for place_order.
pub const CU_LIMIT: u32 = 1_400_000;
pub const PACKET: usize = 1232;
/// Solana's log limit per transaction. A validator drops a log message once
/// it would take the transaction's log to this many bytes or more (the
/// runtime's LogCollector: `bytes_written >= limit`), so a transaction whose
/// lines total LOG_LIMIT or more loses its last events (THESIS-BOOK-SPEC.md,
/// "Solana prediction-escrow" item 5). LiteSVM runs here with no limit, so
/// every line is kept and measured, and any such transaction fails the run.
pub const LOG_LIMIT: usize = 10_000;
pub const LOT: u64 = 10_000;
/// The file's close step: the crank in batches of this many orders.
pub const CRANK_BATCH: usize = 16;

pub fn addr(s: &str) -> Address {
    Address::from_str(s).unwrap()
}

/// A keypair derived from a label, so every run uses the same keys.
pub fn kp(label: &str) -> Keypair {
    let h: [u8; 32] = Sha256::digest(format!("thesis-replay/{label}").as_bytes()).into();
    Keypair::new_from_array(h)
}

pub fn pda(seeds: &[&[u8]], program: &Address) -> Address {
    Address::find_program_address(seeds, program).0
}

pub fn ata(owner: &Address, mint: &Address) -> Address {
    pda(&[owner.as_ref(), addr(TOKEN_PROGRAM).as_ref(), mint.as_ref()], &addr(ATA_PROGRAM))
}

pub fn s(v: &Value) -> String {
    match v {
        Value::String(x) => x.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::Null => "null".into(),
        other => other.to_string(),
    }
}

pub fn u(v: &Value) -> u64 {
    s(v).parse::<u64>().unwrap_or_else(|_| panic!("not a u64: {v}"))
}

pub fn i(v: &Value) -> i64 {
    s(v).parse::<i64>().unwrap_or_else(|_| panic!("not an i64: {v}"))
}

pub fn arr(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap_or_else(|| panic!("not an array: {v}"))
}

pub fn mint_data(authority: &Address, supply: u64) -> Vec<u8> {
    let mut d = vec![0u8; 82];
    d[0..4].copy_from_slice(&1u32.to_le_bytes());
    d[4..36].copy_from_slice(authority.as_ref());
    d[36..44].copy_from_slice(&supply.to_le_bytes());
    d[44] = 6; // decimals
    d[45] = 1; // initialized
    d
}

pub fn token_data(mint: &Address, owner: &Address, amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; 165];
    d[0..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1; // AccountState::Initialized
    d
}

fn b64(sx: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let (mut buf, mut bits) = (0u32, 0u32);
    for c in sx.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => continue,
        };
        buf = (buf << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    out
}

/* ── the file's names and the program's codes ─────────────────────────────
   Every lookup is total: a name with no code, "" included, is None, and the
   caller records it as a mismatch (Cmp::code), never a panic. A refused step
   carries outcome "" and no fills, so a program that accepts what the file
   refuses must still reach the replay's verdict (the mutation check sets such
   steps to ok on purpose). */

pub fn kind_code(name: &str) -> Option<u8> {
    match name {
        "BUY_YES" => Some(1),
        "BUY_NO" => Some(2),
        "SELL_YES" => Some(3),
        "SELL_NO" => Some(4),
        _ => None,
    }
}

pub fn kind_name(code: u8) -> String {
    match code {
        1 => "BUY_YES",
        2 => "BUY_NO",
        3 => "SELL_YES",
        4 => "SELL_NO",
        _ => return format!("?kind{code}"),
    }
    .to_string()
}

pub fn kind_variant(name: &str) -> Option<&'static str> {
    match name {
        "BUY_YES" => Some("BuyYes"),
        "BUY_NO" => Some("BuyNo"),
        "SELL_YES" => Some("SellYes"),
        "SELL_NO" => Some("SellNo"),
        _ => None,
    }
}

pub fn is_buy(kind: &str) -> bool {
    kind == "BUY_YES" || kind == "BUY_NO"
}

pub fn axis(code: u8, price: u8) -> u8 {
    if code == 1 || code == 3 { price } else { 100u8.wrapping_sub(price) }
}

/// 0 for the bids (BUY_YES, SELL_NO), 1 for the asks.
pub fn side_of(code: u8) -> usize {
    if code == 1 || code == 4 { 0 } else { 1 }
}

pub fn fill_type_code(name: &str) -> Option<&'static str> {
    match name {
        "MINT" => Some("0"),
        "NORMAL_YES" => Some("1"),
        "NORMAL_NO" => Some("2"),
        "MERGE" => Some("3"),
        _ => None,
    }
}

pub fn outcome_code(name: &str) -> Option<&'static str> {
    match name {
        "filled" => Some("0"),
        "fill_cap" => Some("1"),
        "ioc" => Some("2"),
        "rest" => Some("3"),
        "book_full" => Some("4"),
        _ => None,
    }
}

pub fn reason_code(name: &str) -> Option<&'static str> {
    match name {
        "filled" => Some("0"),
        "cancelled" => Some("1"),
        "closed" => Some("2"),
        "evicted" => Some("3"),
        _ => None,
    }
}

pub fn value(q: u64, p: u64) -> u64 {
    (q as u128 * p as u128 / 100) as u64
}

pub fn rk(v: u64, rake: u64) -> u64 {
    (v as u128 * rake as u128).div_ceil(10_000) as u64
}

/* ── the report ─────────────────────────────────────────────────────────── */

#[derive(Default)]
pub struct Stats {
    pub txs: u64,
    pub cu_max: BTreeMap<String, u64>,
    pub size_max: BTreeMap<String, usize>,
    pub log_max: BTreeMap<String, usize>,
    pub over_packet: Vec<String>,
    pub over_log: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct Mm {
    pub field: String,
    pub expected: String,
    pub got: String,
    pub note: String,
}

#[derive(Clone, Debug)]
pub struct MmFull {
    pub scenario: String,
    pub step: String,
    pub op: String,
    pub mm: Mm,
}

/// The harness-only settlements (claim, close_orders(2), claim).
#[derive(Default)]
pub struct HarnessOnly {
    pub run: u64,
    pub passed: u64,
    /// By ending and rule: (run, passed).
    pub by_kind: BTreeMap<String, (u64, u64)>,
    /// Scenarios with no harness-only settlement, by reason.
    pub not_eligible: BTreeMap<String, Vec<String>>,
    pub claims_before_crank: u64,
    pub claims_after_crank: u64,
    /// Claims by keys with no ThesisPosition (AccountNotInitialized, read as 0).
    pub no_position_claims: u64,
    pub paid_before_crank: u128,
    pub paid_after_crank: u128,
    pub crank_calls: u64,
    /// Second round (Solana item 9): positions R10 owes nothing at settlement
    /// (losing shares, or none, and no credit) closed before any claim; those
    /// refused BookNotEmpty because their owner still rests an order; and the
    /// claims then refused because the position had closed.
    pub owed_nothing_closed: u64,
    pub owed_nothing_resting: u64,
    pub owed_nothing_claims_refused: u64,
}

/// The harness-only cases (harness_cases.rs): markets the harness builds itself.
#[derive(Default)]
pub struct Cases {
    pub run: u64,
    pub passed: u64,
    pub lines: Vec<String>,
    /// Each worst case's transaction: (what, log bytes, of which event lines,
    /// compute units, transaction bytes).
    pub worst: Vec<(String, usize, usize, u64, usize)>,
    /// Positions closed with no claim and no token account, by ending.
    pub closed_owed_nothing: BTreeMap<String, u64>,
}

#[derive(Default)]
pub struct Report {
    pub scenarios: u64,
    pub steps_run: u64,
    pub steps_passed: u64,
    pub steps_skipped: u64,
    pub settlements_run: u64,
    pub settlements_passed: u64,
    pub seed_run: u64,
    pub seed_passed: u64,
    pub checks: u64,
    pub mismatches: Vec<MmFull>,
    pub skipped: Vec<String>,
    pub blockers: Vec<String>,
    pub fields: BTreeSet<String>,
    pub stats: Stats,
    /// The Solana convention for a key with no ThesisPosition: its withdraw
    /// and its claims are refused with AccountNotInitialized and move nothing,
    /// read as the file's ok and 0.
    pub no_position_withdraws: u64,
    pub no_position_claims: u64,
    /// Refusals seen on chain, by name, against the file's coverage count.
    pub refusals: BTreeMap<String, u64>,
    pub fills: BTreeMap<String, u64>,
    pub harness_only: HarnessOnly,
    pub cases: Cases,
    pub lines: Vec<String>,
}

/// Field names with any [index] or [key] taken out, for the compared-fields list.
fn norm(f: &str) -> String {
    let mut out = String::new();
    let mut depth = 0;
    for c in f.chars() {
        match c {
            '[' => {
                depth += 1;
                out.push('[');
            }
            ']' => {
                depth -= 1;
                out.push(']');
            }
            _ if depth > 0 => {}
            _ => out.push(c),
        }
    }
    out
}

pub struct Cmp<'r> {
    pub mm: Vec<Mm>,
    fields: &'r mut BTreeSet<String>,
    checks: &'r mut u64,
}

impl<'r> Cmp<'r> {
    pub fn new(fields: &'r mut BTreeSet<String>, checks: &'r mut u64) -> Cmp<'r> {
        Cmp { mm: Vec::new(), fields, checks }
    }

    pub fn eq(&mut self, field: &str, expected: impl ToString, got: impl ToString) -> bool {
        self.eq_note(field, expected, got, "")
    }

    pub fn eq_note(&mut self, field: &str, expected: impl ToString, got: impl ToString, note: &str) -> bool {
        *self.checks += 1;
        self.fields.insert(norm(field));
        let (e, g) = (expected.to_string(), got.to_string());
        if e == g {
            true
        } else {
            self.mm.push(Mm { field: field.to_string(), expected: e, got: g, note: note.to_string() });
            false
        }
    }

    pub fn fail(&mut self, field: &str, expected: impl ToString, got: impl ToString, note: &str) {
        *self.checks += 1;
        self.fields.insert(norm(field));
        self.mm.push(Mm { field: field.to_string(), expected: expected.to_string(), got: got.to_string(), note: note.to_string() });
    }

    /// The program's code for a name the file gives (`what`: an outcome, a
    /// fill type, an end reason, an order kind), from one of the lookups above.
    /// A name with no code, "" included, is recorded as a mismatch at `field`
    /// and stands in as "?name", which no account or event carries, so the
    /// comparison it feeds fails as well. A known name adds no check.
    pub fn code(&mut self, field: &str, what: &str, name: &str, code: Option<impl ToString>) -> String {
        match code {
            Some(c) => c.to_string(),
            None => {
                self.fail(field, format!("a known {what}"), format!("{name:?}"), "the file's name has no code in the program");
                format!("?{name}")
            }
        }
    }
}

pub fn record(rep: &mut Report, scenario: &str, step: &str, op: &str, mm: Vec<Mm>) {
    for m in mm {
        rep.mismatches.push(MmFull { scenario: scenario.to_string(), step: step.to_string(), op: op.to_string(), mm: m });
    }
}

/* ── the environment every scenario starts from ─────────────────────────── */

pub struct Env<'a> {
    pub idl: &'a Idl,
    pub program_id: Address,
    pub base: LiteSVM,
    pub admin: Keypair,
    pub backend: Keypair,
    pub override_kp: Keypair,
    pub treasury_owner: Keypair,
    pub mint: Address,
    pub treasury_token: Address,
    pub token_program: Address,
    pub programdata: Address,
    pub events: Vec<(String, Vec<u8>)>,
    /// The tamper control: after every refusal, one lamport is added to one of
    /// the accounts the unchanged check compares, a different one each time,
    /// behind the program's back. Every one must be reported.
    pub tamper: bool,
    pub tamper_applied: Cell<u64>,
    pub tamper_detected: Cell<u64>,
}

impl<'a> Env<'a> {
    /// The program loaded by LiteSVM's upgradeable loader, its programdata
    /// given an upgrade authority (init_thesis_config requires one), a USDC
    /// mint with 6 decimals, Sigma's treasury token account, and the clock at T0.
    pub fn new(idl: &'a Idl, so: &[u8]) -> Result<Env<'a>, String> {
        let program_id = idl.program_id();
        let token_program = addr(TOKEN_PROGRAM);
        let mut svm = LiteSVM::new().with_log_bytes_limit(None);
        let mut clock: Clock = svm.get_sysvar();
        clock.unix_timestamp = T0;
        clock.epoch_start_timestamp = T0;
        svm.set_sysvar(&clock);
        svm.add_program(program_id, so).map_err(|e| format!("LiteSVM could not load the .so: {e:?}"))?;

        let admin = kp("admin");
        let backend = kp("backend");
        let override_kp = kp("override");
        let treasury_owner = kp("sigma-treasury");
        let loader = addr(UPGRADEABLE_LOADER);
        let programdata = pda(&[program_id.as_ref()], &loader);
        let mut pd = svm.get_account(&programdata).ok_or("no programdata account after add_program")?;
        if pd.data.len() < 45 || pd.data[0..4] != 3u32.to_le_bytes() {
            return Err("programdata does not start with UpgradeableLoaderState::ProgramData".into());
        }
        pd.data[12] = 1;
        pd.data[13..45].copy_from_slice(admin.pubkey().as_ref());
        svm.set_account(programdata, pd).map_err(|e| format!("programdata: {e:?}"))?;

        for k in [&admin, &backend, &override_kp] {
            svm.set_account(
                k.pubkey(),
                Account { lamports: 1_000_000_000_000_000, data: vec![], owner: addr(SYSTEM_PROGRAM), executable: false, rent_epoch: u64::MAX },
            )
            .unwrap();
        }
        let mint = kp("usdc-mint").pubkey();
        svm.set_account(
            mint,
            Account {
                lamports: svm.minimum_balance_for_rent_exemption(82),
                data: mint_data(&admin.pubkey(), 0),
                owner: token_program,
                executable: false,
                rent_epoch: u64::MAX,
            },
        )
        .unwrap();
        let treasury_token = ata(&treasury_owner.pubkey(), &mint);
        svm.set_account(
            treasury_token,
            Account {
                lamports: svm.minimum_balance_for_rent_exemption(165),
                data: token_data(&mint, &treasury_owner.pubkey(), 0),
                owner: token_program,
                executable: false,
                rent_epoch: u64::MAX,
            },
        )
        .unwrap();
        Ok(Env {
            idl,
            program_id,
            base: svm,
            admin,
            backend,
            override_kp,
            treasury_owner,
            mint,
            treasury_token,
            token_program,
            programdata,
            events: idl.events(),
            tamper: false,
            tamper_applied: Cell::new(0),
            tamper_detected: Cell::new(0),
        })
    }

    pub fn feed(&self) -> Address {
        pda(&[b"thesis_feed", &FEED], &self.program_id)
    }
}

/* ── one scenario on chain ──────────────────────────────────────────────── */

#[derive(Clone)]
pub struct Chain {
    pub svm: LiteSVM,
    /// USDC moved from / to each key's token account, from the token program's
    /// own Transfer instructions in each committed transaction.
    pub cin: BTreeMap<String, u64>,
    pub cout: BTreeMap<String, u64>,
    /// Each order's value filled (V), derived from the file's own fills.
    pub vf: HashMap<u64, u64>,
    /// The keys that have a ThesisPosition, from the file: the creator from an
    /// accepted create, any key from an accepted placement.
    pub has_pos: BTreeSet<String>,
}

pub struct Sent {
    pub res: Result<TransactionMetadata, FailedTransactionMetadata>,
    pub keys: Vec<Address>,
    /// The serialized transaction's bytes.
    pub size: usize,
}

impl Sent {
    /// The transaction's log, as Solana counts it against LOG_LIMIT: the bytes
    /// of all its lines, of its event lines ("Program data: …") among them,
    /// and its compute units.
    pub fn log_bytes(&self) -> (usize, usize, u64) {
        let meta = match &self.res {
            Ok(m) => m,
            Err(f) => &f.meta,
        };
        let all = meta.logs.iter().map(|l| l.len()).sum();
        let events = meta.logs.iter().filter(|l| l.starts_with("Program data: ")).map(|l| l.len()).sum();
        (all, events, meta.compute_units_consumed)
    }
}

#[derive(Clone, Debug)]
pub struct SlotV {
    pub owner: Address,
    pub id: u64,
    pub left: u64,
    pub vf: u64,
    pub lock: u64,
    pub kind: u8,
    pub price: u8,
}

pub struct BookV {
    pub sides: [Vec<SlotV>; 2],
    pub by_id: HashMap<u64, SlotV>,
    pub problems: Vec<String>,
}

pub enum Ev {
    Want(&'static str, String, Vec<(&'static str, String)>),
}

/// One scenario's addresses, keys and terms.
pub struct Scen<'e, 'a> {
    pub env: &'e Env<'a>,
    pub name: String,
    pub keys: Vec<String>,
    pub kp: HashMap<String, Keypair>,
    pub pubk: HashMap<String, Address>,
    pub token: HashMap<String, Address>,
    pub pos: HashMap<String, Address>,
    pub labels: HashMap<String, String>,
    pub config: Address,
    pub market: Address,
    pub book: Address,
    pub vault: Address,
    pub author: String,
    pub creator: String,
    pub side_cap: u64,
    pub rake_bps: u64,
    /// The market's window, so that it closes `closes_at` seconds after creation.
    pub window_secs: i64,
    pub b0: HashMap<String, u64>,
    pub sc: Value,
}

impl<'e, 'a> Scen<'e, 'a> {
    pub fn show(&self, v: &Value) -> String {
        let t = s(v);
        self.labels.get(&t).cloned().unwrap_or(t)
    }

    pub fn label(&self, a: &Address) -> String {
        self.labels.get(&a.to_string()).cloned().unwrap_or(a.to_string())
    }

    pub fn cu_ix(&self) -> Instruction {
        let mut data = vec![2u8];
        data.extend_from_slice(&CU_LIMIT.to_le_bytes());
        Instruction { program_id: addr(COMPUTE_BUDGET), accounts: vec![], data }
    }

    pub fn send(&self, ch: &mut Chain, stats: &mut Stats, op: &str, ixs: Vec<Instruction>, payer: &Keypair, others: &[&Keypair]) -> Sent {
        ch.svm.expire_blockhash();
        let bh = ch.svm.latest_blockhash();
        let msg = Message::new_with_blockhash(&ixs, Some(&payer.pubkey()), &bh);
        let keys = msg.account_keys.clone();
        let size = 1 + 64 * msg.header.num_required_signatures as usize + msg.serialize().len();
        let mut signers: Vec<&Keypair> = vec![payer];
        for o in others {
            if !signers.iter().any(|x| x.pubkey() == o.pubkey()) {
                signers.push(o);
            }
        }
        let tx = Transaction::new(&signers, msg, bh);
        let res = ch.svm.send_transaction(tx);
        let meta = match &res {
            Ok(m) => m,
            Err(f) => &f.meta,
        };
        stats.txs += 1;
        let cu = stats.cu_max.entry(op.to_string()).or_default();
        *cu = (*cu).max(meta.compute_units_consumed);
        let sz = stats.size_max.entry(op.to_string()).or_default();
        *sz = (*sz).max(size);
        let lb: usize = meta.logs.iter().map(|l| l.len()).sum();
        let lm = stats.log_max.entry(op.to_string()).or_default();
        *lm = (*lm).max(lb);
        if size > PACKET {
            stats.over_packet.push(format!("{}: {op}: {size} bytes", self.name));
        }
        if lb >= LOG_LIMIT {
            stats.over_log.push(format!("{}: {op}: {lb} log bytes", self.name));
        }
        Sent { res, keys, size }
    }

    /// The program's error by name: its own from the IDL's roster, Anchor's
    /// framework errors (AccountNotInitialized and the like) from the log.
    pub fn err_name(&self, f: &FailedTransactionMetadata) -> String {
        for l in &f.meta.logs {
            if let Some(p) = l.find("Error Code: ") {
                let rest = &l[p + 12..];
                return rest.split('.').next().unwrap_or(rest).to_string();
            }
        }
        match &f.err {
            TransactionError::InstructionError(_, InstructionError::Custom(code)) => {
                self.env.idl.error_name(*code).unwrap_or_else(|| format!("Custom({code})"))
            }
            other => format!("{other:?}"),
        }
    }

    pub fn log_tail(meta: &TransactionMetadata) -> String {
        let n = meta.logs.len();
        meta.logs[n.saturating_sub(6)..].join(" | ")
    }

    pub fn now(&self, ch: &Chain) -> i64 {
        ch.svm.get_sysvar::<Clock>().unix_timestamp
    }

    pub fn set_time(ch: &mut Chain, t: i64) {
        let mut c: Clock = ch.svm.get_sysvar();
        c.unix_timestamp = t;
        ch.svm.set_sysvar(&c);
    }

    /// A token account's amount; None when there is no account, or its data is
    /// too short to hold one (a closed account), never a panic.
    pub fn token_amount(&self, ch: &Chain, a: &Address) -> Option<u64> {
        let acc = ch.svm.get_account(a)?;
        acc.data.get(64..72).and_then(|b| b.try_into().ok()).map(u64::from_le_bytes)
    }

    pub fn lamports_of(ch: &Chain, a: &Address) -> u64 {
        ch.svm.get_account(a).map(|x| x.lamports).unwrap_or(0)
    }

    pub fn gone(ch: &Chain, a: &Address) -> &'static str {
        if ch.svm.get_account(a).is_some_and(|x| x.lamports > 0) { "still there" } else { "gone" }
    }

    /// A program account decoded by its IDL type, after its owner and discriminator.
    pub fn decode(&self, ch: &Chain, a: &Address, ty: &str) -> Result<Option<Value>, String> {
        let Some(acc) = ch.svm.get_account(a) else { return Ok(None) };
        if acc.lamports == 0 && acc.data.is_empty() {
            return Ok(None);
        }
        if acc.owner != self.env.program_id {
            return Err(format!("{ty} at {a} is owned by {}", acc.owner));
        }
        let disc = self.env.idl.account_disc(ty);
        if acc.data.len() < 8 || acc.data[..8] != disc[..] {
            return Err(format!("{ty} at {a}: wrong discriminator"));
        }
        let mut d = &acc.data[8..];
        let v = self.env.idl.decode(&defined(ty), &mut d)?;
        if d.iter().any(|b| *b != 0) {
            return Err(format!("{ty}: {} trailing bytes are not zero", d.len()));
        }
        Ok(Some(v))
    }

    pub fn market_v(&self, ch: &Chain) -> Option<Value> {
        self.decode(ch, &self.market, "ThesisMarket").ok().flatten()
    }

    pub fn position_v(&self, ch: &Chain, k: &str) -> Option<Value> {
        self.decode(ch, &self.pos[k], "ThesisPosition").ok().flatten()
    }

    /// Whether the key's ThesisPosition account exists on chain.
    pub fn has_account(&self, ch: &Chain, k: &str) -> bool {
        ch.svm.get_account(&self.pos[k]).is_some_and(|a| a.lamports > 0)
    }

    /// The book account: its fixed part decoded by the IDL, its slots by the
    /// 72-byte layout, each side walked best level first and oldest first along
    /// the FIFO links, with every structural check the engine's layout implies.
    pub fn read_book(&self, ch: &Chain) -> Option<BookV> {
        let acc = ch.svm.get_account(&self.book)?;
        if acc.lamports == 0 && acc.data.is_empty() {
            return None;
        }
        let mut problems = Vec::new();
        if acc.owner != self.env.program_id {
            problems.push(format!("owner {}", acc.owner));
        }
        let d = &acc.data;
        if d.len() < 848 || d[..8] != self.env.idl.account_disc("ThesisBook")[..] {
            problems.push("discriminator or length".into());
            return Some(BookV { sides: [vec![], vec![]], by_id: HashMap::new(), problems });
        }
        let mut hd = &d[8..848];
        let tb = match self.env.idl.decode(&defined("ThesisBook"), &mut hd) {
            Ok(v) => v,
            Err(e) => {
                problems.push(format!("ThesisBook decode: {e}"));
                return Some(BookV { sides: [vec![], vec![]], by_id: HashMap::new(), problems });
            }
        };
        if !hd.is_empty() {
            problems.push(format!("ThesisBook decoded to {} bytes short of 840", hd.len()));
        }
        if s(&tb["market"]) != self.market.to_string() {
            problems.push(format!("book.market is {}", s(&tb["market"])));
        }
        let h = &tb["head"];
        let side_cap = u(&h["side_cap"]);
        if side_cap != self.side_cap {
            problems.push(format!("side_cap {side_cap} not {}", self.side_cap));
        }
        let want_len = 8 + 840 + 2 * side_cap as usize * 72;
        if d.len() != want_len {
            problems.push(format!("length {} not {want_len}", d.len()));
        }
        if u(&h["_pad"]) != 0 {
            problems.push("head _pad not zero".into());
        }
        let count = [u(&arr(&h["count"])[0]), u(&arr(&h["count"])[1])];
        let lvl = |which: &str, sd: usize, x: usize| u(&arr(&arr(&h[which])[sd])[x]) as usize;
        let nslots = (2 * side_cap) as usize;
        let mut slots = Vec::with_capacity(nslots);
        for k in 0..nslots {
            let o = 848 + k * 72;
            if o + 72 > d.len() {
                problems.push(format!("slot {k} past the end"));
                break;
            }
            let b = &d[o..o + 72];
            let r8 = |a: usize| u64::from_le_bytes(b[a..a + 8].try_into().unwrap());
            let r2 = |a: usize| u16::from_le_bytes(b[a..a + 2].try_into().unwrap());
            slots.push((
                SlotV {
                    owner: Address::new_from_array(b[0..32].try_into().unwrap()),
                    id: r8(32),
                    left: r8(40),
                    vf: r8(48),
                    lock: r8(56),
                    kind: b[68],
                    price: b[69],
                },
                r2(64),
                r2(66),
                [b[70], b[71]],
                b.iter().all(|x| *x == 0),
            ));
        }
        let mut seen = vec![false; slots.len()];
        let mut sides: [Vec<SlotV>; 2] = [vec![], vec![]];
        for sd in 0..2 {
            if lvl("head", sd, 0) != 0 || lvl("tail", sd, 0) != 0 {
                problems.push(format!("side {sd}: level 0 is used"));
            }
            let levels: Vec<usize> = if sd == 0 { (1..=99).rev().collect() } else { (1..=99).collect() };
            for x in levels {
                let (mut cur, mut prev) = (lvl("head", sd, x), 0usize);
                while cur != 0 {
                    let ix = cur - 1;
                    let Some((sl, next, sprev, pad, _)) = slots.get(ix) else {
                        problems.push(format!("side {sd} level {x}: link {cur} out of range"));
                        break;
                    };
                    if seen[ix] {
                        problems.push(format!("slot {ix} listed twice"));
                        break;
                    }
                    seen[ix] = true;
                    if sl.kind == 0 || sl.kind > 4 {
                        problems.push(format!("slot {ix} on a list with kind {}", sl.kind));
                    }
                    if *sprev as usize != prev {
                        problems.push(format!("slot {ix}: prev {} not {prev}", sprev));
                    }
                    if side_of(sl.kind) != sd || axis(sl.kind, sl.price) as usize != x {
                        problems.push(format!("order {} (kind {}, price {}) listed at side {sd} level {x}", sl.id, sl.kind, sl.price));
                    }
                    if *pad != [0, 0] {
                        problems.push(format!("slot {ix}: pad not zero"));
                    }
                    if sl.left == 0 || sl.left % LOT != 0 {
                        problems.push(format!("order {} rests with {}", sl.id, sl.left));
                    }
                    if !(sl.kind == 1 || sl.kind == 2) && (sl.lock != 0 || sl.vf != 0) {
                        problems.push(format!("sell order {} has lock {} and V {}", sl.id, sl.lock, sl.vf));
                    }
                    sides[sd].push(sl.clone());
                    prev = cur;
                    cur = *next as usize;
                    if sides[sd].len() > slots.len() {
                        problems.push("a list loops".into());
                        break;
                    }
                }
                if lvl("tail", sd, x) != prev {
                    problems.push(format!("side {sd} level {x}: tail {} not {prev}", lvl("tail", sd, x)));
                }
            }
            if count[sd] != sides[sd].len() as u64 {
                problems.push(format!("side {sd}: count {} but {} listed", count[sd], sides[sd].len()));
            }
            if count[sd] > side_cap {
                problems.push(format!("side {sd}: {} orders over side_cap {side_cap}", count[sd]));
            }
        }
        for (ix, (sl, _, _, _, zero)) in slots.iter().enumerate() {
            if sl.kind != 0 && !seen[ix] {
                problems.push(format!("slot {ix} (order {}) is used but on no list", sl.id));
            }
            if sl.kind == 0 && !*zero {
                problems.push(format!("slot {ix} is empty but not zeroed"));
            }
        }
        if let (Some(b), Some(a)) = (sides[0].first(), sides[1].first())
            && axis(b.kind, b.price) >= axis(a.kind, a.price)
        {
            problems.push(format!("the book crosses: bid x {} >= ask x {}", axis(b.kind, b.price), axis(a.kind, a.price)));
        }
        let mut by_id = HashMap::new();
        for sd in &sides {
            for sl in sd {
                if by_id.insert(sl.id, sl.clone()).is_some() {
                    problems.push(format!("order id {} rests twice", sl.id));
                }
            }
        }
        Some(BookV { sides, by_id, problems })
    }

    /// Every account a refusal could touch: the scenario's, the payees' and
    /// the program's own.
    pub fn snapshot(&self, ch: &Chain) -> Vec<(String, Address, Option<Account>)> {
        let e = self.env;
        let mut list: Vec<(String, Address)> = vec![
            ("config".into(), self.config),
            ("market".into(), self.market),
            ("book".into(), self.book),
            ("vault".into(), self.vault),
            ("feed".into(), e.feed()),
            ("mint".into(), e.mint),
            ("treasury_token".into(), e.treasury_token),
            ("backend".into(), e.backend.pubkey()),
            ("admin".into(), e.admin.pubkey()),
            ("override".into(), e.override_kp.pubkey()),
            ("treasury_owner".into(), e.treasury_owner.pubkey()),
            ("programdata".into(), e.programdata),
        ];
        for k in &self.keys {
            list.push((format!("position:{k}"), self.pos[k]));
            list.push((format!("token:{k}"), self.token[k]));
            list.push((format!("wallet:{k}"), self.pubk[k]));
        }
        list.into_iter().map(|(l, a)| (l, a, ch.svm.get_account(&a))).collect()
    }

    /// A refusal changed nothing: every account involved is byte-identical,
    /// except the fee payer, which paid exactly the transaction's fee.
    ///
    /// Under the tamper control one lamport is first added, behind the
    /// program's back, to one account the check compares (a different one each
    /// time; never the fee payer, nor the program's own programdata), and the
    /// check must report that account.
    pub fn check_unchanged(&self, ch: &mut Chain, before: &[(String, Address, Option<Account>)], fee: u64, c: &mut Cmp, tag: &str) {
        let tampered = if self.env.tamper {
            let live: Vec<&(String, Address, Option<Account>)> = before
                .iter()
                .filter(|(_, a, x)| {
                    *a != self.env.backend.pubkey()
                        && *a != self.env.programdata
                        && x.as_ref().is_some_and(|x| x.lamports > 0)
                        && ch.svm.get_account(a).is_some_and(|y| y.lamports > 0)
                })
                .collect();
            if live.is_empty() {
                c.fail(&format!("{tag}.tamper"), "an account to tamper with", "none", "tamper control");
                None
            } else {
                let n = self.env.tamper_applied.get();
                let (label, a, _) = live[(n as usize) % live.len()];
                let mut acc = ch.svm.get_account(a).unwrap();
                acc.lamports += 1;
                ch.svm.set_account(*a, acc).unwrap();
                self.env.tamper_applied.set(n + 1);
                Some(label.clone())
            }
        } else {
            None
        };
        let after = self.snapshot(ch);
        for ((label, a, x), (_, _, y)) in before.iter().zip(after.iter()) {
            if *a == self.env.backend.pubkey() {
                match (x, y) {
                    (Some(x), Some(y)) => {
                        c.eq(&format!("{tag}.unchanged[backend].data"), "same", if x.data == y.data && x.owner == y.owner { "same" } else { "changed" });
                        c.eq(&format!("{tag}.fee[backend]"), fee, x.lamports.saturating_sub(y.lamports));
                    }
                    _ => c.fail(&format!("{tag}.unchanged[backend]"), "present", "missing", ""),
                }
                continue;
            }
            let got = match (x, y) {
                (None, None) => "same".to_string(),
                (Some(x), Some(y)) if x == y => "same".to_string(),
                (Some(x), Some(y)) => format!(
                    "changed (lamports {}->{}, data {})",
                    x.lamports,
                    y.lamports,
                    if x.data == y.data { "same" } else { "differs" }
                ),
                (None, Some(_)) => "created".to_string(),
                (Some(_), None) => "deleted".to_string(),
            };
            let same = c.eq(&format!("{tag}.unchanged[{label}]"), "same", got);
            if !same && tampered.as_deref() == Some(label.as_str()) {
                self.env.tamper_detected.set(self.env.tamper_detected.get() + 1);
            }
        }
    }

    /// Program events from "Program data:" log lines, by the IDL's discriminators.
    pub fn events(&self, logs: &[String]) -> Vec<(String, Value)> {
        let mut out = Vec::new();
        for l in logs {
            let Some(rest) = l.strip_prefix("Program data: ") else { continue };
            for chunk in rest.split(' ') {
                let b = b64(chunk);
                if b.len() < 8 {
                    out.push(("?short".into(), Value::Null));
                    continue;
                }
                match self.env.events.iter().find(|(_, d)| d[..] == b[..8]) {
                    Some((name, _)) => {
                        let mut d = &b[8..];
                        match self.env.idl.decode(&defined(name), &mut d) {
                            Ok(v) if d.is_empty() => out.push((name.clone(), v)),
                            Ok(_) => out.push((format!("{name}?trailing"), Value::Null)),
                            Err(e) => out.push((format!("{name}?{e}"), Value::Null)),
                        }
                    }
                    None => out.push(("?unknown".into(), Value::Null)),
                }
            }
        }
        out
    }

    pub fn sent_events(&self, sents: &[&Sent]) -> Vec<(String, Value)> {
        let mut evs = Vec::new();
        for sn in sents {
            if let Ok(m) = &sn.res {
                evs.extend(self.events(&m.logs));
            }
        }
        evs
    }

    pub fn cmp_events(&self, c: &mut Cmp, got: &[(String, Value)], want: &[Ev]) {
        let names = |v: &[(String, Value)]| v.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>().join(",");
        let want_names = want.iter().map(|Ev::Want(n, _, _)| *n).collect::<Vec<_>>().join(",");
        if !c.eq("events", &want_names, names(got)) {
            return;
        }
        for (Ev::Want(_, label, fields), (_, gv)) in want.iter().zip(got) {
            for (f, ev) in fields {
                let gotv = match &gv[*f] {
                    Value::Array(_) => gv[*f].to_string(),
                    other => self.show(other),
                };
                c.eq(&format!("{label}.{f}"), ev, gotv);
            }
        }
    }

    /// Every SPL Token Transfer the transaction made: (source, destination, authority, amount).
    /// One whose accounts or amount cannot be read (the token program would
    /// not have run it) is listed from and to the null address for u64::MAX,
    /// so the money checks report it rather than the harness panicking.
    pub fn transfers(&self, sent: &Sent) -> Vec<(Address, Address, Address, u64)> {
        let mut out = Vec::new();
        let Ok(meta) = &sent.res else { return out };
        let null = Address::new_from_array([0; 32]);
        for inner in &meta.inner_instructions {
            for ii in inner {
                let ci = &ii.instruction;
                if sent.keys.get(ci.program_id_index as usize) != Some(&self.env.token_program) {
                    continue;
                }
                let acct = |j: usize| ci.accounts.get(j).and_then(|k| sent.keys.get(*k as usize)).copied();
                let amount = || ci.data.get(1..9).and_then(|b| b.try_into().ok()).map(u64::from_le_bytes);
                let t = match ci.data.first() {
                    Some(3) => (acct(0), acct(1), acct(2), amount()),
                    Some(12) => (acct(0), acct(2), acct(3), amount()),
                    _ => continue,
                };
                out.push(match t {
                    (Some(src), Some(dst), Some(auth), Some(amt)) => (src, dst, auth, amt),
                    _ => (null, null, null, u64::MAX),
                });
            }
        }
        out
    }

    pub fn key_of_token(&self, a: &Address) -> Option<String> {
        self.keys.iter().find(|k| self.token[*k] == *a).cloned()
    }

    /// The money of one step: pulled from the key into the vault, paid from the
    /// vault to the key, and nothing else. Also books it into in and out.
    pub fn check_money(&self, ch: &mut Chain, c: &mut Cmp, sent: &[Sent], key: &str, pulled: u64, paid: u64) {
        let (mut got_in, mut got_out, mut other) = (0u64, 0u64, Vec::new());
        // "" (the close, the halt) names no key: every transfer is "other".
        let (tok, wallet) = (self.token.get(key), self.pubk.get(key));
        for sn in sent {
            for (src, dst, auth, amt) in self.transfers(sn) {
                if tok == Some(&src) && dst == self.vault && wallet == Some(&auth) {
                    got_in = got_in.saturating_add(amt);
                } else if src == self.vault && tok == Some(&dst) && auth == self.market {
                    got_out = got_out.saturating_add(amt);
                } else {
                    other.push(format!("{} -> {} by {}: {amt}", self.label(&src), self.label(&dst), self.label(&auth)));
                }
                // Whatever a program moves, the harness's sums never overflow.
                if let Some(x) = self.key_of_token(&src).and_then(|k| ch.cin.get_mut(&k)) {
                    *x = x.saturating_add(amt);
                }
                if let Some(x) = self.key_of_token(&dst).and_then(|k| ch.cout.get_mut(&k)) {
                    *x = x.saturating_add(amt);
                }
            }
        }
        c.eq("money.pulled", pulled, got_in);
        c.eq("money.paid", paid, got_out);
        c.eq("money.other_transfers", "none", if other.is_empty() { "none".to_string() } else { other.join("; ") });
    }

    /// The USDC one pay moved from the vault to `to`, the market signing, and
    /// whether it moved anything else.
    pub fn paid_to(&self, sent: &Sent, to: &Address) -> (u64, usize) {
        let ts = self.transfers(sent);
        let moved = ts.iter().filter(|t| t.0 == self.vault && t.1 == *to && t.2 == self.market).fold(0u64, |a, t| a.saturating_add(t.3));
        let others = ts.iter().filter(|t| !(t.0 == self.vault && t.1 == *to && t.2 == self.market)).count();
        (moved, others)
    }

    /// Sends `ixs`, which must be refused with `want` and change nothing.
    pub fn refused(&self, ch: &mut Chain, stats: &mut Stats, c: &mut Cmp, field: &str, op: &str, ixs: Vec<Instruction>, others: &[&Keypair], want: &str) {
        let snap = self.snapshot(ch);
        let sn = self.send(ch, stats, op, ixs, &self.env.backend, others);
        match &sn.res {
            Ok(_) => c.fail(field, want, "ok", "accepted"),
            Err(f) => {
                c.eq_note(field, want, self.err_name(f), &Self::log_tail(&f.meta));
                self.check_unchanged(ch, &snap, f.meta.fee, c, field);
            }
        }
    }

    /// Sends `ixs`, which must succeed; the metadata, or None after recording why not.
    pub fn accepted(&self, ch: &mut Chain, stats: &mut Stats, c: &mut Cmp, field: &str, op: &str, ixs: Vec<Instruction>, others: &[&Keypair]) -> Option<Sent> {
        let sn = self.send(ch, stats, op, ixs, &self.env.backend, others);
        match &sn.res {
            Ok(_) => Some(sn),
            Err(f) => {
                c.fail(field, "ok", self.err_name(f), &Self::log_tail(&f.meta));
                None
            }
        }
    }

    /// An SPL Token transfer of `amount` from `from`'s token account straight
    /// into the vault, around the program.
    pub fn stray_ix(&self, from: &str, amount: u64) -> Instruction {
        let mut data = vec![3u8]; // SPL Token Transfer
        data.extend_from_slice(&amount.to_le_bytes());
        Instruction {
            program_id: self.env.token_program,
            accounts: vec![AccountMeta::new(self.token[from], false), AccountMeta::new(self.vault, false), AccountMeta::new_readonly(self.pubk[from], true)],
            data,
        }
    }

    /* ── instructions the settlement checks share ── */

    /// place_order by `k`: kind by name (BUY_YES …), price in cents, qty in
    /// share units, IOC or GTC; `rem` the makers' and any victim's positions.
    /// None for a kind with no variant or a key not in the scenario: the
    /// caller records it, and nothing is sent.
    pub fn ix_place(&self, k: &str, kind: &str, price: u64, qty: u64, ioc: bool, rem: Vec<AccountMeta>) -> Option<Instruction> {
        let args = [json!(kind_variant(kind)?), json!(price), json!(qty.to_string()), json!(if ioc { "Ioc" } else { "Gtc" })];
        Some(self.env.idl.ix(
            "place_order",
            &[
                ("config", self.config),
                ("market", self.market),
                ("book", self.book),
                ("vault", self.vault),
                ("position", *self.pos.get(k)?),
                ("owner", *self.pubk.get(k)?),
                ("payer", self.env.backend.pubkey()),
                ("owner_token", *self.token.get(k)?),
                ("token_program", self.env.token_program),
                ("system_program", addr(SYSTEM_PROGRAM)),
                ("feed", self.env.feed()),
            ],
            &args,
            rem,
        ))
    }

    /// The owner closes its own USDC account, as any holder may: SPL Token
    /// Burn of its whole balance, then CloseAccount, its lamports to its wallet.
    pub fn ix_close_token_account(&self, k: &str, balance: u64) -> Vec<Instruction> {
        let mut burn = vec![8u8]; // SPL Token Burn
        burn.extend_from_slice(&balance.to_le_bytes());
        let tp = self.env.token_program;
        vec![
            Instruction {
                program_id: tp,
                accounts: vec![AccountMeta::new(self.token[k], false), AccountMeta::new(self.env.mint, false), AccountMeta::new_readonly(self.pubk[k], true)],
                data: burn,
            },
            Instruction {
                program_id: tp,
                accounts: vec![AccountMeta::new(self.token[k], false), AccountMeta::new(self.pubk[k], false), AccountMeta::new_readonly(self.pubk[k], true)],
                data: vec![9u8], // SPL Token CloseAccount
            },
        ]
    }

    pub fn ix_claim(&self, k: &str) -> Instruction {
        self.env.idl.ix(
            "claim_thesis",
            &[("market", self.market), ("vault", self.vault), ("position", self.pos[k]), ("to", self.token[k]), ("token_program", self.env.token_program)],
            &[],
            vec![],
        )
    }

    pub fn ix_withdraw(&self, k: &str) -> Instruction {
        self.env.idl.ix(
            "withdraw_credit",
            &[("market", self.market), ("vault", self.vault), ("position", self.pos[k]), ("to", self.token[k]), ("token_program", self.env.token_program)],
            &[],
            vec![],
        )
    }

    /// The crank: up to `max` orders, the owners' positions in the crank's order.
    /// An owner not in the scenario names no account (the callers report it;
    /// the program then finds the order's position missing).
    pub fn ix_close_orders(&self, owners: &[String], max: usize) -> Instruction {
        let rem: Vec<AccountMeta> = owners.iter().filter_map(|k| self.pos.get(k)).map(|p| AccountMeta::new(*p, false)).collect();
        self.env.idl.ix("close_orders", &[("market", self.market), ("book", self.book)], &[json!(max as u64)], rem)
    }

    pub fn ix_close_book(&self) -> Instruction {
        self.env.idl.ix("close_thesis_book", &[("market", self.market), ("book", self.book), ("rent_payer", self.env.backend.pubkey())], &[], vec![])
    }

    pub fn ix_close_position(&self, k: &str) -> Instruction {
        self.env.idl.ix(
            "close_thesis_position",
            &[("market", self.market), ("book", self.book), ("position", self.pos[k]), ("rent_payer", self.env.backend.pubkey())],
            &[],
            vec![],
        )
    }

    pub fn ix_close_market(&self) -> Instruction {
        self.env.idl.ix(
            "close_thesis_market",
            &[
                ("config", self.config),
                ("market", self.market),
                ("book", self.book),
                ("vault", self.vault),
                ("treasury", self.env.treasury_token),
                ("rent_payer", self.env.backend.pubkey()),
                ("token_program", self.env.token_program),
            ],
            &[],
            vec![],
        )
    }

    pub fn ix_distribute(&self, leg: &str, to: Address) -> Instruction {
        self.env.idl.ix(
            "distribute_thesis_fee",
            &[("config", self.config), ("market", self.market), ("vault", self.vault), ("to", to), ("token_program", self.env.token_program)],
            &[json!(leg)],
            vec![],
        )
    }

    /// The three legs: (the FeeLeg variant, its event code, its payee, the file's field).
    pub fn legs(&self) -> [(&'static str, &'static str, Address, &'static str); 3] {
        [
            ("Sigma", "0", self.env.treasury_token, "leg_sigma"),
            ("Author", "1", self.token[&self.author], "leg_author"),
            ("Creator", "2", self.token[&self.creator], "leg_creator"),
        ]
    }

    /// An OrderEnded event as the file records the order. An end reason with
    /// no code is a mismatch at `{label}.reason_name`.
    pub fn ended_event(&self, c: &mut Cmp, label: String, e: &Value) -> Ev {
        let reason = s(&e["reason"]);
        let reason = c.code(&format!("{label}.reason_name"), "end reason", &reason, reason_code(&reason));
        Ev::Want(
            "OrderEnded",
            label,
            vec![
                ("market", "market".into()),
                ("id", s(&e["id"])),
                ("owner", s(&e["key"])),
                ("reason", reason),
                ("left", s(&e["left"])),
                ("lock", s(&e["lock"])),
            ],
        )
    }

    pub fn paid_event(&self, label: String, k: &str, kind: &str, amount: u64) -> Ev {
        Ev::Want("ThesisPaid", label, vec![("market", "market".into()), ("owner", k.to_string()), ("kind", kind.into()), ("amount", amount.to_string())])
    }
}
