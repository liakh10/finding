use super::*;
use alloc::vec;
use alloc::vec::Vec;
use alloc::string::String;
use solana_instruction::Instruction;

extern crate std;

fn sample(case: &Pubkey, bump: u8, status_: u8, option: u8, grade_: u8, final_after: u64, review: bool) -> Vec<u8> {
    let mut d = Vec::with_capacity(FINDING_LEN);
    d.extend_from_slice(&FINDING_DISCRIMINATOR);
    d.push(1);
    d.extend_from_slice(case.as_ref());
    d.extend_from_slice(&[7u8; 32]); // asker
    d.push(option);
    d.push(standard::CLEAR);
    d.push(status_);
    for v in [2u32, 1, 0, 0, 0, 0] {
        d.extend_from_slice(&v.to_le_bytes());
    }
    d.extend_from_slice(&3u32.to_le_bytes());
    d.push(3);
    d.push(3);
    d.push(grade_);
    d.extend_from_slice(&1u16.to_le_bytes());
    d.extend_from_slice(&100u64.to_le_bytes());
    d.extend_from_slice(&final_after.to_le_bytes());
    d.push(review as u8);
    d.push(NONE);
    d.extend_from_slice(&[8u8; 32]); // payer
    d.push(bump);
    assert_eq!(d.len(), FINDING_LEN);
    d
}

fn with_account<R>(key: Pubkey, owner: Pubkey, mut data: Vec<u8>, f: impl FnOnce(&AccountInfo) -> R) -> R {
    let mut lamports = 1_000_000u64;
    let acc = AccountInfo::new(&key, false, false, &mut lamports, &mut data, &owner, false);
    f(&acc)
}

#[test]
fn discriminators() {
    use std::process::Command;
    let _ = Command::new("true"); // keep std linked in tests
    assert_eq!(FINDING_DISCRIMINATOR, [207, 23, 56, 14, 197, 170, 203, 34]);
}

#[test]
fn reads_and_checks_a_finding() {
    let case = Pubkey::new_from_array([5u8; 32]);
    let (pda, bump) = finding_address(&case);
    let f = with_account(pda, ID, sample(&case, bump, status::PROVISIONAL, 0, grade::SEALED_B, 9000, false), |a| read_finding(a, &case)).unwrap();
    assert_eq!(f.option, 0);
    assert_eq!(f.letter(), b'A');
    assert_eq!(f.votes[0], 2);
    assert_eq!(f.bench, 1);
    assert!(!f.is_final(8999));
    assert!(f.is_final(9000));
    // finality, grade and status rules
    let ok = |slot, min| with_account(pda, ID, sample(&case, bump, status::PROVISIONAL, 0, grade::SEALED_B, 9000, false), |a| require_final(a, &case, slot, Policy { min_grade: min, allow_attested: false }));
    assert_eq!(ok(8999, grade::SEALED_B), Err(FindingError::NotFinal));
    assert_eq!(ok(9000, grade::SEALED_B), Ok(0));
    assert_eq!(ok(9000, grade::SEALED_A), Err(FindingError::GradeTooLow));
    let review = with_account(pda, ID, sample(&case, bump, status::PROVISIONAL, 0, grade::SEALED_B, 9000, true), |a| require_final(a, &case, 99_999, Policy::default()));
    assert_eq!(review, Err(FindingError::NotFinal));
    let none = with_account(pda, ID, sample(&case, bump, status::NO_FINDING, NONE, NONE, 9000, false), |a| require_final(a, &case, 9000, Policy::default()));
    assert_eq!(none, Err(FindingError::NoFinding));
    let pending = with_account(pda, ID, sample(&case, bump, status::PENDING, NONE, NONE, 0, false), |a| require_final(a, &case, 9000, Policy::default()));
    assert_eq!(pending, Err(FindingError::Pending));
    let over = with_account(pda, ID, sample(&case, bump, status::OVERTURNED, 1, grade::SEALED_A, u64::MAX, false), |a| require_final(a, &case, 0, Policy::default()));
    assert_eq!(over, Ok(1));
    // FF-10: attested seats are refused by default and accepted only on purpose
    let att = |p: Policy| with_account(pda, ID, sample(&case, bump, status::FINAL, 0, grade::ATTESTED, 0, false), |a| require_final(a, &case, 0, p));
    assert_eq!(att(Policy::default()), Err(FindingError::Attested));
    assert_eq!(att(Policy::SEALED_A), Err(FindingError::Attested));
    assert_eq!(att(Policy::ALLOW_ATTESTED), Ok(0));
    assert_eq!(Policy::default(), Policy::SEALED);
}

#[test]
fn refuses_substitution() {
    let case = Pubkey::new_from_array([5u8; 32]);
    let other = Pubkey::new_from_array([6u8; 32]);
    let (pda, bump) = finding_address(&case);
    let (pda_other, bump_other) = finding_address(&other);
    // foreign owner
    assert_eq!(with_account(pda, Pubkey::new_from_array([9u8; 32]), sample(&case, bump, 1, 0, 1, 0, false), |a| read_finding(a, &case)), Err(FindingError::WrongOwner));
    // another case's finding passed for this case
    assert_eq!(with_account(pda_other, ID, sample(&other, bump_other, 1, 0, 1, 0, false), |a| read_finding(a, &case)), Err(FindingError::WrongCase));
    // right bytes at a wrong address
    assert_eq!(with_account(Pubkey::new_from_array([1u8; 32]), ID, sample(&case, bump, 1, 0, 1, 0, false), |a| read_finding(a, &case)), Err(FindingError::WrongCase));
    // wrong discriminator, wrong size
    let mut d = sample(&case, bump, 1, 0, 1, 0, false);
    d[0] ^= 1;
    assert_eq!(with_account(pda, ID, d, |a| read_finding(a, &case)), Err(FindingError::NotAFinding));
    let mut d = sample(&case, bump, 1, 0, 1, 0, false);
    d.push(0);
    assert_eq!(with_account(pda, ID, d, |a| read_finding(a, &case)), Err(FindingError::NotAFinding));
    let _ = vec![0u8];
}

/// The builders against the committed IDL: discriminators, account names in order, signer/writable flags.
#[test]
fn idl_matches() {
    let idl = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../program/idl/finding.json")).unwrap();
    let v: serde_json::Value = serde_json::from_str(&idl).unwrap();
    let find = |name: &str| -> (Vec<u8>, Vec<(String, bool, bool)>) {
        let i = v["instructions"].as_array().unwrap().iter().find(|x| x["name"] == name).unwrap_or_else(|| panic!("{name} not in the IDL"));
        let disc = i["discriminator"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as u8).collect();
        let accs = i["accounts"].as_array().unwrap().iter().map(|a| (a["name"].as_str().unwrap().into(), a["signer"].as_bool().unwrap_or(false), a["writable"].as_bool().unwrap_or(false))).collect();
        (disc, accs)
    };
    let k = Pubkey::new_from_array([3u8; 32]);
    let cases: Vec<(&str, Instruction)> = vec![
        ("create_record", ix::create_record(&k, &k, 1, 10, 20)),
        ("write_record", ix::write_record(&k, 1, 0, &[1, 2])),
        ("prepare_record", ix::prepare_record(&k, 1, 4096)),
        ("ask", ix::ask(&ix::Ask { payer: k, asker: k, nonce: 1, bench_id: 7, standard: 1, answer_slots: 1500, review_slots: 0, callback: None, holder_token: None, review_bench_id: None })),
        ("cite", ix::cite(&k)),
        ("finding_of", ix::finding_of(&k)),
    ];
    for (name, i) in cases {
        let (disc, accs) = find(name);
        assert_eq!(&i.data[..8], &disc[..], "{name} discriminator");
        assert_eq!(i.accounts.len(), accs.len(), "{name} account count");
        for (m, (n, s, w)) in i.accounts.iter().zip(accs.iter()) {
            assert_eq!(m.is_signer, *s, "{name}.{n} signer");
            assert_eq!(m.is_writable, *w, "{name}.{n} writable");
        }
    }
}

#[test]
fn ask_args_and_pdas() {
    let asker = Pubkey::new_from_array([3u8; 32]);
    let i = ix::ask(&ix::Ask { payer: asker, asker, nonce: 9, bench_id: 7, standard: 1, answer_slots: 1500, review_slots: 0, callback: None, holder_token: None, review_bench_id: None });
    assert_eq!(i.data.len(), 8 + 8 + 2 + 1 + 8 + 8 + 1);
    assert_eq!(i.accounts[4].pubkey, ID, "no review window: absent review bench = program id");
    assert_eq!(i.accounts[6].pubkey, case_address(&asker, 9).0);
    assert_eq!(i.accounts[7].pubkey, finding_address(&case_address(&asker, 9).0).0);
    assert_eq!(i.accounts[10].pubkey, ID, "absent holder token = program id");
    let accs = [Pubkey::new_from_array([4u8; 32])];
    let j = ix::ask(&ix::Ask { payer: asker, asker, nonce: 9, bench_id: 7, standard: 1, answer_slots: 1500, review_slots: 0, callback: Some(ix::Callback { program: asker, accounts: &accs, writable: 1 }), holder_token: None, review_bench_id: Some(8) });
    assert_eq!(j.data.len(), i.data.len() + 32 + 4 + 32 + 1);
    assert_eq!(j.accounts[4].pubkey, ix::bench_address(8));
}

#[test]
fn finding_view_decodes() {
    let mut d = vec![1u8];
    d.extend_from_slice(&[5u8; 32]);
    d.extend_from_slice(&[0, 2, 1, 1, 2]);
    for v in [3u32, 0, 0, 0, 0, 0] {
        d.extend_from_slice(&v.to_le_bytes());
    }
    d.extend_from_slice(&[3, 3]);
    d.extend_from_slice(&77u64.to_le_bytes());
    let v = FindingView::decode(&d).unwrap();
    assert_eq!((v.option, v.status, v.is_final, v.grade, v.votes[0], v.final_after_slot), (0, 2, true, 2, 3, 77));
}

/// The decoder's field order is the IDL's (a layout change in the program fails here first).
#[test]
fn finding_layout_matches_idl() {
    let idl = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../program/idl/finding.json")).unwrap();
    let v: serde_json::Value = serde_json::from_str(&idl).unwrap();
    let t = v["types"].as_array().unwrap().iter().find(|x| x["name"] == "Finding").unwrap();
    let names: Vec<&str> = t["type"]["fields"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["version", "case", "asker", "option", "standard", "status", "votes", "seated_weight", "answered", "seats", "grade", "bench", "provisional_slot", "final_after_slot", "review_pending", "original_option", "payer", "bump"]);
    let disc = v["accounts"].as_array().unwrap().iter().find(|x| x["name"] == "Finding").unwrap()["discriminator"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as u8).collect::<Vec<u8>>();
    assert_eq!(disc, FINDING_DISCRIMINATOR);
}

/// The per-case callback authority matches the IDL's seeds for `callback.authority` (A2-09).
#[test]
fn callback_authority_seeds() {
    let idl = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../program/idl/finding.json")).unwrap();
    let v: serde_json::Value = serde_json::from_str(&idl).unwrap();
    let cb = v["instructions"].as_array().unwrap().iter().find(|x| x["name"] == "callback").unwrap();
    let auth = cb["accounts"].as_array().unwrap().iter().find(|a| a["name"] == "authority").unwrap();
    let seeds = auth["pda"]["seeds"].as_array().unwrap();
    assert_eq!(seeds[0]["value"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as u8).collect::<Vec<u8>>(), b"callback");
    assert_eq!(seeds[1]["path"], "case");
    let case = Pubkey::new_from_array([5u8; 32]);
    assert_ne!(callback_authority(&case), callback_authority(&Pubkey::new_from_array([6u8; 32])));
}
