//! The program's Anchor IDL, read at run time: instruction discriminators,
//! account metas in IDL order, Borsh encoding of arguments and decoding of
//! accounts and events, all driven by the IDL's own type definitions.

use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use solana_address::Address;
use solana_instruction::{AccountMeta, Instruction};
use std::str::FromStr;

pub struct IxAccount {
    pub name: String,
    pub writable: bool,
    pub signer: bool,
    pub address: Option<Address>,
}

pub struct Idl {
    pub root: Value,
}

fn bytes_of(v: &Value) -> Vec<u8> {
    v.as_array()
        .expect("byte array")
        .iter()
        .map(|b| u8::try_from(b.as_u64().expect("byte")).expect("byte range"))
        .collect()
}

pub fn sighash(prefix: &str, name: &str) -> Vec<u8> {
    Sha256::digest(format!("{prefix}:{name}").as_bytes())[..8].to_vec()
}

pub fn defined(name: &str) -> Value {
    json!({ "defined": { "name": name } })
}

fn take<'a>(d: &mut &'a [u8], n: usize) -> Result<&'a [u8], String> {
    if d.len() < n {
        return Err(format!("decode: wanted {n} bytes, {} left", d.len()));
    }
    let (h, t) = d.split_at(n);
    *d = t;
    Ok(h)
}

/// An integer given as a JSON string or number.
fn int_of(v: &Value) -> Result<i128, String> {
    match v {
        Value::String(s) => s.parse::<i128>().map_err(|e| format!("integer {s:?}: {e}")),
        Value::Number(n) => n
            .as_i64()
            .map(i128::from)
            .or_else(|| n.as_u64().map(i128::from))
            .ok_or_else(|| format!("integer {n}")),
        other => Err(format!("not an integer: {other}")),
    }
}

fn uint_of(v: &Value) -> Result<u128, String> {
    match v {
        Value::String(s) => s.parse::<u128>().map_err(|e| format!("unsigned {s:?}: {e}")),
        Value::Number(n) => n.as_u64().map(u128::from).ok_or_else(|| format!("unsigned {n}")),
        other => Err(format!("not an unsigned integer: {other}")),
    }
}

impl Idl {
    pub fn load(path: &str) -> Idl {
        let s = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("read {path}: {e}"));
        Idl { root: serde_json::from_str(&s).expect("IDL is JSON") }
    }

    pub fn program_id(&self) -> Address {
        Address::from_str(self.root["address"].as_str().expect("IDL address")).expect("IDL address parses")
    }

    fn section(&self, s: &str) -> &Vec<Value> {
        self.root[s].as_array().unwrap_or_else(|| panic!("IDL has no {s}"))
    }

    fn find(&self, s: &str, name: &str) -> &Value {
        self.section(s)
            .iter()
            .find(|x| x["name"].as_str() == Some(name))
            .unwrap_or_else(|| panic!("IDL {s} has no {name}"))
    }

    pub fn ix_disc(&self, name: &str) -> Vec<u8> {
        bytes_of(&self.find("instructions", name)["discriminator"])
    }

    pub fn ix_accounts(&self, name: &str) -> Vec<IxAccount> {
        self.find("instructions", name)["accounts"]
            .as_array()
            .expect("accounts")
            .iter()
            .map(|a| {
                assert!(a.get("accounts").is_none(), "nested account groups are not used by these instructions");
                assert!(a.get("optional").is_none(), "optional accounts are not used by these instructions");
                IxAccount {
                    name: a["name"].as_str().unwrap().to_string(),
                    writable: a["writable"].as_bool().unwrap_or(false),
                    signer: a["signer"].as_bool().unwrap_or(false),
                    address: a["address"].as_str().map(|s| Address::from_str(s).unwrap()),
                }
            })
            .collect()
    }

    pub fn ix_args(&self, name: &str) -> Vec<(String, Value)> {
        self.find("instructions", name)["args"]
            .as_array()
            .expect("args")
            .iter()
            .map(|a| (a["name"].as_str().unwrap().to_string(), a["type"].clone()))
            .collect()
    }

    pub fn account_disc(&self, name: &str) -> Vec<u8> {
        bytes_of(&self.find("accounts", name)["discriminator"])
    }

    pub fn events(&self) -> Vec<(String, Vec<u8>)> {
        self.section("events")
            .iter()
            .map(|e| (e["name"].as_str().unwrap().to_string(), bytes_of(&e["discriminator"])))
            .collect()
    }

    pub fn type_def(&self, name: &str) -> &Value {
        self.find("types", name)
    }

    pub fn error_name(&self, code: u32) -> Option<String> {
        self.section("errors")
            .iter()
            .find(|e| e["code"].as_u64() == Some(code as u64))
            .map(|e| e["name"].as_str().unwrap().to_string())
    }

    /// The IDL's discriminators against Anchor's defaults (sha256 prefixes), so a
    /// stale IDL cannot silently drive the wrong handler.
    pub fn self_check(&self) -> Vec<String> {
        let mut bad = Vec::new();
        for ix in self.section("instructions") {
            let n = ix["name"].as_str().unwrap();
            if bytes_of(&ix["discriminator"]) != sighash("global", n) {
                bad.push(format!("instruction {n}: discriminator is not sha256(global:{n})"));
            }
        }
        for a in self.section("accounts") {
            let n = a["name"].as_str().unwrap();
            if bytes_of(&a["discriminator"]) != sighash("account", n) {
                bad.push(format!("account {n}: discriminator is not sha256(account:{n})"));
            }
        }
        for e in self.section("events") {
            let n = e["name"].as_str().unwrap();
            if bytes_of(&e["discriminator"]) != sighash("event", n) {
                bad.push(format!("event {n}: discriminator is not sha256(event:{n})"));
            }
        }
        bad
    }

    /// Borsh-encode `v` as IDL type `ty`.
    pub fn encode(&self, ty: &Value, v: &Value, out: &mut Vec<u8>) -> Result<(), String> {
        if let Some(p) = ty.as_str() {
            match p {
                "bool" => out.push(u8::from(v.as_bool().ok_or_else(|| format!("bool: {v}"))?)),
                "u8" => out.push(u8::try_from(uint_of(v)?).map_err(|_| format!("u8 range: {v}"))?),
                "u16" => out.extend_from_slice(&u16::try_from(uint_of(v)?).map_err(|_| format!("u16 range: {v}"))?.to_le_bytes()),
                "u32" => out.extend_from_slice(&u32::try_from(uint_of(v)?).map_err(|_| format!("u32 range: {v}"))?.to_le_bytes()),
                "u64" => out.extend_from_slice(&u64::try_from(uint_of(v)?).map_err(|_| format!("u64 range: {v}"))?.to_le_bytes()),
                "u128" => out.extend_from_slice(&uint_of(v)?.to_le_bytes()),
                "i32" => out.extend_from_slice(&i32::try_from(int_of(v)?).map_err(|_| format!("i32 range: {v}"))?.to_le_bytes()),
                "i64" => out.extend_from_slice(&i64::try_from(int_of(v)?).map_err(|_| format!("i64 range: {v}"))?.to_le_bytes()),
                "pubkey" => {
                    let a = Address::from_str(v.as_str().ok_or_else(|| format!("pubkey: {v}"))?).map_err(|e| format!("pubkey {v}: {e:?}"))?;
                    out.extend_from_slice(a.as_ref());
                }
                other => return Err(format!("encode: unsupported primitive {other}")),
            }
            return Ok(());
        }
        if let Some(a) = ty.get("array") {
            let (t, n) = (&a[0], a[1].as_u64().ok_or("array length")? as usize);
            let items = v.as_array().ok_or_else(|| format!("array: {v}"))?;
            if items.len() != n {
                return Err(format!("array of {n}: got {}", items.len()));
            }
            for it in items {
                self.encode(t, it, out)?;
            }
            return Ok(());
        }
        if let Some(t) = ty.get("option") {
            if v.is_null() {
                out.push(0);
            } else {
                out.push(1);
                self.encode(t, v, out)?;
            }
            return Ok(());
        }
        if let Some(t) = ty.get("vec") {
            let items = v.as_array().ok_or_else(|| format!("vec: {v}"))?;
            out.extend_from_slice(&(items.len() as u32).to_le_bytes());
            for it in items {
                self.encode(t, it, out)?;
            }
            return Ok(());
        }
        if let Some(d) = ty.get("defined") {
            let name = d["name"].as_str().or_else(|| d.as_str()).ok_or("defined name")?;
            let td = &self.type_def(name)["type"];
            match td["kind"].as_str() {
                Some("struct") => {
                    let obj = v.as_object().ok_or_else(|| format!("{name}: want an object, got {v}"))?;
                    let fields = td["fields"].as_array().ok_or("struct fields")?;
                    if obj.len() != fields.len() {
                        return Err(format!("{name}: {} fields given, {} in the IDL", obj.len(), fields.len()));
                    }
                    for f in fields {
                        let fname = f["name"].as_str().unwrap();
                        let fv = obj.get(fname).ok_or_else(|| format!("{name}.{fname} missing"))?;
                        self.encode(&f["type"], fv, out).map_err(|e| format!("{name}.{fname}: {e}"))?;
                    }
                }
                Some("enum") => {
                    let want = v.as_str().ok_or_else(|| format!("{name}: want a variant name, got {v}"))?;
                    let vars = td["variants"].as_array().ok_or("variants")?;
                    let i = vars
                        .iter()
                        .position(|x| x["name"].as_str() == Some(want))
                        .ok_or_else(|| format!("{name} has no variant {want}"))?;
                    if vars[i].get("fields").is_some() {
                        return Err(format!("{name}::{want} has fields: unsupported"));
                    }
                    out.push(i as u8);
                }
                k => return Err(format!("{name}: unsupported kind {k:?}")),
            }
            return Ok(());
        }
        Err(format!("encode: unsupported type {ty}"))
    }

    /// Decode IDL type `ty` from the front of `d`. Integers come back as decimal
    /// strings, pubkeys as base58, enum values as the variant's name.
    pub fn decode(&self, ty: &Value, d: &mut &[u8]) -> Result<Value, String> {
        if let Some(p) = ty.as_str() {
            let v = match p {
                "bool" => {
                    let b = take(d, 1)?[0];
                    if b > 1 {
                        return Err(format!("bool byte {b}"));
                    }
                    Value::Bool(b == 1)
                }
                "u8" => Value::String(take(d, 1)?[0].to_string()),
                "u16" => Value::String(u16::from_le_bytes(take(d, 2)?.try_into().unwrap()).to_string()),
                "u32" => Value::String(u32::from_le_bytes(take(d, 4)?.try_into().unwrap()).to_string()),
                "u64" => Value::String(u64::from_le_bytes(take(d, 8)?.try_into().unwrap()).to_string()),
                "u128" => Value::String(u128::from_le_bytes(take(d, 16)?.try_into().unwrap()).to_string()),
                "i32" => Value::String(i32::from_le_bytes(take(d, 4)?.try_into().unwrap()).to_string()),
                "i64" => Value::String(i64::from_le_bytes(take(d, 8)?.try_into().unwrap()).to_string()),
                "pubkey" => {
                    let b: [u8; 32] = take(d, 32)?.try_into().unwrap();
                    Value::String(Address::new_from_array(b).to_string())
                }
                other => return Err(format!("decode: unsupported primitive {other}")),
            };
            return Ok(v);
        }
        if let Some(a) = ty.get("array") {
            let (t, n) = (&a[0], a[1].as_u64().ok_or("array length")? as usize);
            let mut items = Vec::with_capacity(n);
            for _ in 0..n {
                items.push(self.decode(t, d)?);
            }
            return Ok(Value::Array(items));
        }
        if let Some(t) = ty.get("option") {
            return match take(d, 1)?[0] {
                0 => Ok(Value::Null),
                1 => self.decode(t, d),
                b => Err(format!("option tag {b}")),
            };
        }
        if let Some(t) = ty.get("vec") {
            let n = u32::from_le_bytes(take(d, 4)?.try_into().unwrap()) as usize;
            let mut items = Vec::with_capacity(n);
            for _ in 0..n {
                items.push(self.decode(t, d)?);
            }
            return Ok(Value::Array(items));
        }
        if let Some(dn) = ty.get("defined") {
            let name = dn["name"].as_str().or_else(|| dn.as_str()).ok_or("defined name")?;
            let td = &self.type_def(name)["type"];
            return match td["kind"].as_str() {
                Some("struct") => {
                    let mut m = Map::new();
                    for f in td["fields"].as_array().ok_or("struct fields")? {
                        let fname = f["name"].as_str().unwrap();
                        let fv = self.decode(&f["type"], d).map_err(|e| format!("{name}.{fname}: {e}"))?;
                        m.insert(fname.to_string(), fv);
                    }
                    Ok(Value::Object(m))
                }
                Some("enum") => {
                    let i = take(d, 1)?[0] as usize;
                    let vars = td["variants"].as_array().ok_or("variants")?;
                    let var = vars.get(i).ok_or_else(|| format!("{name}: variant index {i} out of range"))?;
                    if var.get("fields").is_some() {
                        return Err(format!("{name}: variant with fields unsupported"));
                    }
                    Ok(Value::String(var["name"].as_str().unwrap().to_string()))
                }
                k => Err(format!("{name}: unsupported kind {k:?}")),
            };
        }
        Err(format!("decode: unsupported type {ty}"))
    }

    /// An instruction: the IDL's discriminator and Borsh-encoded args, and its
    /// accounts in IDL order (flags from the IDL), then `remaining`.
    pub fn ix(&self, name: &str, accts: &[(&str, Address)], args: &[Value], remaining: Vec<AccountMeta>) -> Instruction {
        let mut data = self.ix_disc(name);
        let arg_types = self.ix_args(name);
        assert_eq!(arg_types.len(), args.len(), "{name}: argument count");
        for ((an, t), v) in arg_types.iter().zip(args) {
            self.encode(t, v, &mut data).unwrap_or_else(|e| panic!("{name}.{an}: {e}"));
        }
        let idl_accts = self.ix_accounts(name);
        for (n, _) in accts {
            assert!(idl_accts.iter().any(|a| a.name == *n), "{name}: the IDL has no account {n}");
        }
        let mut metas = Vec::with_capacity(idl_accts.len() + remaining.len());
        for a in &idl_accts {
            let given = accts.iter().find(|(n, _)| *n == a.name).map(|x| x.1);
            let addr = match (given, a.address) {
                (Some(g), Some(fixed)) => {
                    assert_eq!(g, fixed, "{name}.{}: fixed address", a.name);
                    g
                }
                (Some(g), None) => g,
                (None, Some(fixed)) => fixed,
                (None, None) => panic!("{name}: no address for account {}", a.name),
            };
            metas.push(AccountMeta { pubkey: addr, is_signer: a.signer, is_writable: a.writable });
        }
        metas.extend(remaining);
        Instruction { program_id: self.program_id(), accounts: metas, data }
    }
}
