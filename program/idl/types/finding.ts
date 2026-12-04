/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/finding.json`.
 */
export type Finding = {
  "address": "spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p",
  "metadata": {
    "name": "finding",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Finding of Fact: an on-chain bench of AI models. Cases asked by any program, seats answered through Apostille notaries and checked word for word on chain, findings any program reads"
  },
  "instructions": [
    {
      "name": "activateBench",
      "docs": [
        "Permissionless once the notice passed and every template of the bench is active (passed in seat order)."
      ],
      "discriminator": [
        202,
        98,
        180,
        148,
        52,
        190,
        237,
        241
      ],
      "accounts": [
        {
          "name": "bench",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  101,
                  110,
                  99,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "bench.id",
                "account": "bench"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "activateTemplate",
      "docs": [
        "Permissionless once the notice passed."
      ],
      "discriminator": [
        115,
        200,
        6,
        47,
        249,
        246,
        82,
        181
      ],
      "accounts": [
        {
          "name": "template",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "ask",
      "docs": [
        "State a case. The Record (written and full size) is checked, hashed, locked and given the escaped prompt; the payer pays the",
        "seat fees, the crank reserve and the finding bond into the case, and the court fee to the pools (none when the passed token",
        "account holds holder_threshold of the root coin). The asker signs (a program asks through invoke_signed)."
      ],
      "discriminator": [
        97,
        30,
        35,
        43,
        106,
        251,
        150,
        185
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "asker",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "bench",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  101,
                  110,
                  99,
                  104
                ]
              },
              {
                "kind": "arg",
                "path": "benchId"
              }
            ]
          }
        },
        {
          "name": "reviewBench",
          "docs": [
            "the bench's review bench (required with a review window: the finding bond covers its seat fees, FF-32)"
          ],
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  101,
                  110,
                  99,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "reviewBench.id",
                "account": "bench"
              }
            ]
          }
        },
        {
          "name": "record",
          "writable": true
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "asker"
              },
              {
                "kind": "arg",
                "path": "nonce"
              }
            ]
          }
        },
        {
          "name": "finding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "reviewFund",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "holderToken",
          "optional": true
        },
        {
          "name": "slotHashes"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": "u64"
        },
        {
          "name": "benchId",
          "type": "u16"
        },
        {
          "name": "standard",
          "type": "u8"
        },
        {
          "name": "answerSlots",
          "type": "u64"
        },
        {
          "name": "reviewSlots",
          "type": "u64"
        },
        {
          "name": "callback",
          "type": {
            "option": {
              "defined": {
                "name": "callbackSpec"
              }
            }
          }
        }
      ]
    },
    {
      "name": "assign",
      "docs": [
        "Crank: fixes the draw seed (SlotHashes of ask_slot + 2, FF-06) and names each seat's phase-0 clerk(s). Remaining accounts:",
        "page 0 of each seat's provider roll and the pages holding the drawn indexes. Paid crank_fee from the escrow."
      ],
      "discriminator": [
        73,
        66,
        125,
        203,
        81,
        41,
        64,
        135
      ],
      "accounts": [
        {
          "name": "cranker",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "slotHashes"
        }
      ],
      "args": [
        {
          "name": "bounds",
          "type": {
            "vec": "u32"
          }
        }
      ]
    },
    {
      "name": "callback",
      "docs": [
        "Crank, once, after the tally: CPI into the asker's callback program, signed by the case's `[\"callback\", case]` PDA, with data",
        "sha256(\"global:on_finding\")[..8] ‖ case ‖ u8 option ‖ u8 status and accounts [authority (signer), finding, case, spec...]."
      ],
      "discriminator": [
        245,
        250,
        10,
        62,
        218,
        252,
        239,
        91
      ],
      "accounts": [
        {
          "name": "cranker",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "finding",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "authority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  108,
                  108,
                  98,
                  97,
                  99,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "callbackProgram"
        }
      ],
      "args": []
    },
    {
      "name": "chargeRelease",
      "docs": [
        "R4-04/R5-02: anyone, once a released Take's reveal window passed without the reveal: the clerk pays what a proven drop costs",
        "(cheat_bps of its bond) plus the silent taker's price (max(bond * miss_bps, the seat fee)), at most its bond, to the Review Fund,",
        "and is barred like a proven drop (cheats + 1). Never revealing is then strictly worse than revealing and being caught, so a",
        "clerk that dropped a readable answer gains nothing by hiding its salt. Once per Take."
      ],
      "discriminator": [
        59,
        60,
        204,
        74,
        214,
        142,
        80,
        252
      ],
      "accounts": [
        {
          "name": "cranker",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "take",
          "writable": true
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "clerk"
              }
            ]
          }
        },
        {
          "name": "reviewFund",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        }
      ]
    },
    {
      "name": "cite",
      "docs": [
        "\"Program P relied on finding F\": counted only when called by another program (CPI, FF-19); emits the caller (the top-level",
        "instruction's program)."
      ],
      "discriminator": [
        249,
        73,
        244,
        3,
        189,
        107,
        112,
        146
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "finding",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "finding.case",
                "account": "finding"
              }
            ]
          }
        },
        {
          "name": "instructions"
        }
      ],
      "args": []
    },
    {
      "name": "claimClerk",
      "discriminator": [
        5,
        160,
        254,
        242,
        44,
        117,
        121,
        46
      ],
      "accounts": [
        {
          "name": "key",
          "signer": true
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "key"
              }
            ]
          }
        },
        {
          "name": "owner",
          "writable": true,
          "relations": [
            "clerk"
          ]
        }
      ],
      "args": []
    },
    {
      "name": "closeAdminAccount",
      "docs": [
        "Closing: a roll page, a template or a bench: rent to the dev."
      ],
      "discriminator": [
        209,
        178,
        4,
        205,
        9,
        21,
        156,
        21
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "account",
          "writable": true
        },
        {
          "name": "dev",
          "writable": true,
          "relations": [
            "config"
          ]
        }
      ],
      "args": []
    },
    {
      "name": "closeAnswer",
      "docs": [
        "Abandon a buffer: rent back to its owner."
      ],
      "discriminator": [
        107,
        248,
        18,
        210,
        186,
        222,
        137,
        134
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case"
        },
        {
          "name": "buffer",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        }
      ]
    },
    {
      "name": "closeBegin",
      "discriminator": [
        161,
        49,
        64,
        17,
        104,
        205,
        191,
        182
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "closeCase",
      "docs": [
        "Crank, exit_slots after the finding is final (FZ-05: proofs stay possible until then): the Record and the Case close (rent and the rest of the escrow, the finding bond included,",
        "to the payer), the Review closes (rent to the reviewer). The Finding stays for the programs that read it (FF-16)."
      ],
      "discriminator": [
        188,
        7,
        71,
        62,
        186,
        245,
        29,
        55
      ],
      "accounts": [
        {
          "name": "cranker",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "finding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "record",
          "writable": true
        },
        {
          "name": "review",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "payer",
          "writable": true
        },
        {
          "name": "reviewer",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "closeClerk",
      "docs": [
        "Closing: a clerk's bond, earnings and rent to its owner (no exit wait)."
      ],
      "discriminator": [
        145,
        251,
        131,
        12,
        126,
        122,
        156,
        47
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "clerk"
              }
            ]
          }
        },
        {
          "name": "owner",
          "writable": true,
          "relations": [
            "clerk"
          ]
        }
      ],
      "args": []
    },
    {
      "name": "closeConfig",
      "docs": [
        "Closing, last: the Review Fund, the treasury and the config to the dev; nothing of ours stays open."
      ],
      "discriminator": [
        145,
        9,
        72,
        157,
        95,
        125,
        61,
        85
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "reviewFund",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "dev",
          "writable": true,
          "relations": [
            "config"
          ]
        }
      ],
      "args": []
    },
    {
      "name": "closeFinding",
      "docs": [
        "Closing: a Finding whose case already closed: rent to its payer."
      ],
      "discriminator": [
        75,
        252,
        175,
        206,
        114,
        1,
        81,
        134
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "finding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "finding.case",
                "account": "finding"
              }
            ]
          }
        },
        {
          "name": "case"
        },
        {
          "name": "payer",
          "writable": true,
          "relations": [
            "finding"
          ]
        }
      ],
      "args": []
    },
    {
      "name": "closeRecord",
      "docs": [
        "A record never asked: its rent back to its payer."
      ],
      "discriminator": [
        111,
        192,
        122,
        188,
        38,
        234,
        242,
        249
      ],
      "accounts": [
        {
          "name": "asker",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "record",
          "writable": true
        },
        {
          "name": "payer",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": "u64"
        }
      ]
    },
    {
      "name": "closeStray",
      "docs": [
        "Closing: a Record never asked, an answer buffer, a Take: rent to whoever paid it (the account says)."
      ],
      "discriminator": [
        163,
        193,
        44,
        23,
        131,
        166,
        154,
        35
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "account",
          "writable": true
        },
        {
          "name": "to",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "closeTake",
      "docs": [
        "The Take's rent back to its clerk once the case is closed (until then a Take keeps a clerk from a second salt, A2-18)."
      ],
      "discriminator": [
        222,
        219,
        182,
        209,
        49,
        122,
        188,
        145
      ],
      "accounts": [
        {
          "name": "key",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case"
        },
        {
          "name": "take",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "commitAttested",
      "docs": [
        "commit = sha256(\"FOF-COMMIT-1\" ‖ case ‖ u8 seat ‖ clerk ‖ u8 option ‖ reasons_hash ‖ nonce). Only the phase's designated pair",
        "(or the third after a split) commits; attested benches from the start, sealed-or-attested benches from half the window.",
        "Remaining accounts: the provider's roll pages for the phase's indexes."
      ],
      "discriminator": [
        124,
        195,
        171,
        209,
        87,
        76,
        161,
        29
      ],
      "accounts": [
        {
          "name": "key",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "key"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        },
        {
          "name": "commit",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "createRecord",
      "docs": [
        "The Record account for (asker, nonce): sized for the Record bytes v1 (`raw_len`) and the escaped prompt `ask` writes",
        "(`prompt_len`, computed by the client from CONTRACT §3); grown by `grow_record` past 10,240 bytes."
      ],
      "discriminator": [
        116,
        124,
        63,
        58,
        126,
        204,
        178,
        10
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "asker",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "record",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": "u64"
        },
        {
          "name": "rawLen",
          "type": "u32"
        },
        {
          "name": "promptLen",
          "type": "u32"
        }
      ]
    },
    {
      "name": "exitClerk",
      "docs": [
        "Permissionless after the exit delay: bond, earnings and rent to the owner. R5-01: the clerk's roll entries go on their rolls'",
        "free lists (the next first join takes them before a roll grows), so recycled bonds cannot pile up departed entries.",
        "Remaining accounts (writable): page 0 and the entry's page of every provider the clerk has an entry in (roll_pos != NO_POS)."
      ],
      "discriminator": [
        248,
        56,
        104,
        116,
        46,
        124,
        240,
        131
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "clerk"
              }
            ]
          }
        },
        {
          "name": "owner",
          "writable": true,
          "relations": [
            "clerk"
          ]
        }
      ],
      "args": []
    },
    {
      "name": "findingOf",
      "docs": [
        "Return data (borsh FindingView): the finding with its effective finality at this slot."
      ],
      "discriminator": [
        147,
        98,
        14,
        150,
        188,
        96,
        73,
        15
      ],
      "accounts": [
        {
          "name": "finding",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "finding.case",
                "account": "finding"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "forceCloseCase",
      "docs": [
        "Closing: any case at once. Answered seats were paid at their posts; everything else the case holds (unanswered seat fees,",
        "cranks, the finding bond) and its rent go to the payer, the Record's rent to its payer, a review's escrow and rent to the",
        "reviewer, the Finding's rent to the payer."
      ],
      "discriminator": [
        101,
        219,
        61,
        206,
        80,
        227,
        216,
        249
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "finding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "record",
          "writable": true
        },
        {
          "name": "review",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "payer",
          "writable": true
        },
        {
          "name": "reviewer",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "growRecord",
      "discriminator": [
        176,
        65,
        2,
        14,
        13,
        184,
        55,
        130
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "record",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initConfig",
      "docs": [
        "The upgrade authority makes the config: admin = dev = itself, the launch parameters, the Apostille program id and the",
        "cluster's genesis hash (`domain`, bound into every seat salt), and the two pools."
      ],
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "reviewFund",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "programData"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "apostilleProgram",
          "type": "pubkey"
        },
        {
          "name": "domain",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "openAnswer",
      "docs": [
        "An answer buffer (`[\"answer\", case, seat, owner]`) for the receipt, its proof and the canonical response (payload layout in",
        "CONTRACT §1), grown by write_answer as needed."
      ],
      "discriminator": [
        116,
        141,
        235,
        99,
        121,
        239,
        9,
        90
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case"
        },
        {
          "name": "buffer",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        },
        {
          "name": "len",
          "type": "u32"
        }
      ]
    },
    {
      "name": "openRoll",
      "docs": [
        "A page of a provider's roll (anyone pays its rent; page 0 first, then each page once the previous is full)."
      ],
      "discriminator": [
        0,
        249,
        57,
        177,
        199,
        231,
        89,
        138
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "roll",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  108,
                  108
                ]
              },
              {
                "kind": "arg",
                "path": "provider"
              },
              {
                "kind": "arg",
                "path": "page"
              }
            ]
          }
        },
        {
          "name": "previous",
          "optional": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "provider",
          "type": "u16"
        },
        {
          "name": "page",
          "type": "u16"
        }
      ]
    },
    {
      "name": "postSealedAnswer",
      "docs": [
        "The sealed answer (CONTRACT §5): the clerk's Take, the receipt verified by CPI, the bench's policy, the request rebuilt from",
        "the template and the prompt with the revealed salt, the response hashed against the seal, the letter read. Pays the seat fee",
        "to the clerk; the buffer's rent goes back to it."
      ],
      "discriminator": [
        188,
        228,
        70,
        13,
        152,
        200,
        164,
        137
      ],
      "accounts": [
        {
          "name": "key",
          "docs": [
            "the clerk key (signs, gets the buffer's rent back)"
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "record"
        },
        {
          "name": "template"
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "key"
              }
            ]
          }
        },
        {
          "name": "take"
        },
        {
          "name": "buffer",
          "writable": true
        },
        {
          "name": "apostilleProgram"
        },
        {
          "name": "apostilleConfig"
        },
        {
          "name": "notary"
        },
        {
          "name": "batchLog"
        },
        {
          "name": "epoch",
          "optional": true
        },
        {
          "name": "eventAuthority"
        },
        {
          "name": "program"
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        },
        {
          "name": "secret",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "prepareRecord",
      "docs": [
        "The asker (a program through its PDA signer), after the Record is written and full size, as many times as it takes (FZ-16;",
        "signed, FF-34: nobody else can freeze a record half-written): checks the text rules and writes the",
        "escaped prompt for the case [\"case\", asker, nonce] in place, at most `max_bytes` of the record text per call (the head on the",
        "first call, the closing fence, the rule and the record hash on the last). No write_record after the first call."
      ],
      "discriminator": [
        183,
        88,
        202,
        27,
        27,
        175,
        183,
        173
      ],
      "accounts": [
        {
          "name": "asker",
          "signer": true
        },
        {
          "name": "record",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": "u64"
        },
        {
          "name": "maxBytes",
          "type": "u32"
        }
      ]
    },
    {
      "name": "proposeBench",
      "docs": [
        "The bench's seats are the templates passed as remaining accounts, in order."
      ],
      "discriminator": [
        198,
        72,
        193,
        38,
        91,
        239,
        12,
        158
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "bench",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  101,
                  110,
                  99,
                  104
                ]
              },
              {
                "kind": "arg",
                "path": "id"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "id",
          "type": "u16"
        },
        {
          "name": "name",
          "type": "bytes"
        },
        {
          "name": "weights",
          "type": {
            "vec": "u16"
          }
        },
        {
          "name": "fees",
          "type": {
            "vec": "u64"
          }
        },
        {
          "name": "minGrade",
          "type": "u8"
        },
        {
          "name": "mode",
          "type": "u8"
        },
        {
          "name": "minSeats",
          "type": "u8"
        },
        {
          "name": "requireWitnessed",
          "type": "bool"
        },
        {
          "name": "reviewBench",
          "type": "u16"
        }
      ]
    },
    {
      "name": "proposeTemplate",
      "docs": [
        "A template's fixed bytes are written in chunks (`write_template`), then `publish_template` checks them against `hash` (the",
        "PDA seed) and starts the public notice."
      ],
      "discriminator": [
        28,
        119,
        150,
        54,
        235,
        118,
        211,
        238
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "template",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  101,
                  109,
                  112,
                  108,
                  97,
                  116,
                  101
                ]
              },
              {
                "kind": "arg",
                "path": "hash"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "hash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "provider",
          "type": "u16"
        },
        {
          "name": "endpoint",
          "type": "u16"
        },
        {
          "name": "model",
          "type": "bytes"
        },
        {
          "name": "maxTokens",
          "type": "u32"
        },
        {
          "name": "prefixLen",
          "type": "u32"
        },
        {
          "name": "bodyLen",
          "type": "u32"
        },
        {
          "name": "locator",
          "type": "bytes"
        },
        {
          "name": "stopOk",
          "type": "bytes"
        },
        {
          "name": "close",
          "type": "bytes"
        }
      ]
    },
    {
      "name": "proveCherryPick",
      "docs": [
        "Anyone, with a second sealed answer under a counted seat's request commit (another leaf and response commit, bit5 clear, its",
        "call started evidence_gap before the post, FF-23): the seat's vote is void and the clerk's seat fee goes back to the payer from",
        "its unclaimed earnings. When the evidence is Grade A or better (FF-24) and streamed, or its response bytes (in the prover's",
        "buffer) read another letter (FF-03), it is a cherry pick: cheat_bps of the bond is slashed (the prover takes half, up to cheat_cap,",
        "the rest goes to the Review Fund) and the clerk answers no more. Otherwise it is a redraw: no slash. A provisional finding is",
        "re-tallied; a final one stands."
      ],
      "discriminator": [
        213,
        10,
        101,
        118,
        248,
        74,
        111,
        73
      ],
      "accounts": [
        {
          "name": "prover",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "finding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "template"
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "clerk"
              }
            ]
          }
        },
        {
          "name": "payer",
          "writable": true
        },
        {
          "name": "reviewFund",
          "writable": true
        },
        {
          "name": "buffer",
          "writable": true
        },
        {
          "name": "apostilleProgram"
        },
        {
          "name": "apostilleConfig"
        },
        {
          "name": "notary"
        },
        {
          "name": "batchLog"
        },
        {
          "name": "epoch",
          "optional": true
        },
        {
          "name": "eventAuthority"
        },
        {
          "name": "program"
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        }
      ]
    },
    {
      "name": "proveReleased",
      "docs": [
        "R3-01/R4-04: anyone, against a released Take whose salt was revealed: a sealed answer under its request commit (the revealed",
        "salt) whose call started at or before the release (step 1), from a notary of at least the seat's grade floor, not faulted, that",
        "the answer check reads (its bytes in the prover's buffer), or any streamed one, is an answer the clerk dropped. The clerk pays",
        "cheat_bps of its bond (the prover takes half, up to cheat_cap; the rest to the Review Fund) and answers no more."
      ],
      "discriminator": [
        114,
        255,
        71,
        119,
        193,
        32,
        102,
        239
      ],
      "accounts": [
        {
          "name": "prover",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "record"
        },
        {
          "name": "template"
        },
        {
          "name": "take",
          "writable": true
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "clerk"
              }
            ]
          }
        },
        {
          "name": "reviewFund",
          "writable": true
        },
        {
          "name": "buffer",
          "writable": true
        },
        {
          "name": "apostilleProgram"
        },
        {
          "name": "apostilleConfig"
        },
        {
          "name": "notary"
        },
        {
          "name": "batchLog"
        },
        {
          "name": "epoch",
          "optional": true
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        }
      ]
    },
    {
      "name": "pruneClerk",
      "docs": [
        "Anyone: a clerk that can no longer answer (a proven cherry pick, a bond below clerk_bond_sealed, or exiting) is taken out of a",
        "provider's roll, so no phase is drawn for it. Remaining accounts as for set_cap off."
      ],
      "discriminator": [
        45,
        167,
        161,
        17,
        164,
        210,
        207,
        200
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "clerk"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "provider",
          "type": "u16"
        }
      ]
    },
    {
      "name": "publishTemplate",
      "discriminator": [
        73,
        54,
        161,
        59,
        199,
        53,
        124,
        239
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "template",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "redesignate",
      "docs": [
        "Anyone, when a seat's phase ended without an answer (or, after an attested split, at once for the third clerk): the next",
        "phase's clerk(s) are fixed from the hash of the slot the phase ended (later than the roll's last change, A2-01). A sealed seat",
        "whose phase clerk took it and posted nothing loses miss_bps of its bond to the Review Fund (A2-02: a take is a commitment).",
        "Remaining accounts: the provider's roll pages, then the taker's Clerk account when the seat was taken this phase."
      ],
      "discriminator": [
        8,
        85,
        207,
        111,
        76,
        148,
        22,
        196
      ],
      "accounts": [
        {
          "name": "cranker",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "reviewFund",
          "writable": true
        },
        {
          "name": "slotHashes"
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        },
        {
          "name": "bound",
          "type": "u32"
        }
      ]
    },
    {
      "name": "registerClerk",
      "docs": [
        "A clerk key registers with its bond (held in the Clerk account); `owner` gets the bond and the earnings back."
      ],
      "discriminator": [
        72,
        205,
        170,
        196,
        142,
        34,
        171,
        211
      ],
      "accounts": [
        {
          "name": "key",
          "writable": true,
          "signer": true
        },
        {
          "name": "ownerAccount",
          "docs": [
            "the owner (= the owner arg) signs: a key someone holds (A2-17)"
          ],
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "key"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "owner",
          "type": "pubkey"
        },
        {
          "name": "bond",
          "type": "u64"
        },
        {
          "name": "region",
          "type": "u16"
        }
      ]
    },
    {
      "name": "releaseSeat",
      "docs": [
        "R2-02/R3-04/R4-04: the seat's taker hands the seat back, with no receipt needed (an answer that cannot count, a notary that",
        "refused, a failed call). Step 1 of 2: the seat is free and the Take can never post, but the salt stays secret; the clerk reveals",
        "it with `reveal_release` from released_slot + EVIDENCE_GAP to released_slot + EVIDENCE_GAP + RELEASE_REVEAL (else",
        "`charge_release` charges it as a silent taker). Every call started at or before the release is then evidence (prove_released):",
        "nobody but the clerk could call under the salt before the reveal, and a notary's clock lags less than EVIDENCE_GAP."
      ],
      "discriminator": [
        222,
        199,
        126,
        134,
        66,
        153,
        185,
        190
      ],
      "accounts": [
        {
          "name": "key",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "take",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        }
      ]
    },
    {
      "name": "requestExit",
      "docs": [
        "Leave every roll first (set_cap off); the bond comes back exit_slots later, and not before the clerk's counted answers can",
        "no longer be reviewed or proven (FF-14)."
      ],
      "discriminator": [
        121,
        186,
        203,
        74,
        138,
        218,
        135,
        151
      ],
      "accounts": [
        {
          "name": "key",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "key"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "requestReview",
      "docs": [
        "Anyone, within the review window: the Full Court of the case's review bench (always sealed) answers the same case. Deposit =",
        "the court's seat fees + stake (max(review_stake_min, case fees * mult)) + two cranks."
      ],
      "discriminator": [
        188,
        34,
        192,
        201,
        180,
        119,
        132,
        104
      ],
      "accounts": [
        {
          "name": "reviewer",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "finding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "courtBench",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  101,
                  110,
                  99,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "case.reviewBench",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "slotHashes"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "retireBench",
      "discriminator": [
        68,
        97,
        19,
        238,
        15,
        174,
        241,
        68
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "bench",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  101,
                  110,
                  99,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "bench.id",
                "account": "bench"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "retireTemplate",
      "docs": [
        "No new bench may use a retired template; benches that hold it are retired separately."
      ],
      "discriminator": [
        17,
        65,
        241,
        254,
        218,
        113,
        64,
        56
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "template",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "revealAttested",
      "docs": [
        "Opens the commit once the seat has its commits (or the commit window closed), within reveal_slots after that window."
      ],
      "discriminator": [
        67,
        100,
        144,
        200,
        17,
        254,
        43,
        230
      ],
      "accounts": [
        {
          "name": "key",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        },
        {
          "name": "option",
          "type": "u8"
        },
        {
          "name": "reasonsHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "nonce",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "revealRelease",
      "docs": [
        "R4-04, step 2 of a release: the clerk reveals its salt (ReleaseRevealed; kept in the Take) no earlier than EVIDENCE_GAP after",
        "the release and no later than RELEASE_REVEAL after that. Hunters then check every receipt under the seat commit (prove_released)."
      ],
      "discriminator": [
        253,
        250,
        125,
        73,
        234,
        107,
        117,
        222
      ],
      "accounts": [
        {
          "name": "key",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "take",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        },
        {
          "name": "secret",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "setCap",
      "docs": [
        "Join or leave (off: the entry stays the clerk's with its left slot; nothing moves, FF-36) a provider's roll. A first join",
        "takes the head of the roll's free list (R5-01) and appends only when the list is empty; a rejoin reuses the clerk's own entry.",
        "`reuse` is a check only: NO_POS, or the position the client expects (the free head / its own entry).",
        "Remaining accounts: page 0, and the page of the entry (its own, the free head's, or the append page), writable."
      ],
      "discriminator": [
        209,
        207,
        121,
        129,
        115,
        39,
        220,
        4
      ],
      "accounts": [
        {
          "name": "key",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "key"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "provider",
          "type": "u16"
        },
        {
          "name": "on",
          "type": "bool"
        },
        {
          "name": "reuse",
          "type": "u32"
        }
      ]
    },
    {
      "name": "setParams",
      "discriminator": [
        27,
        234,
        178,
        52,
        147,
        2,
        187,
        141
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "params",
          "type": {
            "defined": {
              "name": "params"
            }
          }
        }
      ]
    },
    {
      "name": "setPaused",
      "docs": [
        "bit 0: no new cases, bit 1: no new clerks or capabilities, bit 2: no new reviews"
      ],
      "discriminator": [
        91,
        60,
        125,
        192,
        176,
        225,
        166,
        218
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "flags",
          "type": "u8"
        }
      ]
    },
    {
      "name": "setRootMint",
      "docs": [
        "The root coin ($FACT): a payer whose passed token account holds holder_threshold whole tokens pays no court fee."
      ],
      "discriminator": [
        44,
        41,
        83,
        247,
        144,
        198,
        174,
        89
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint"
        }
      ],
      "args": []
    },
    {
      "name": "settleAttested",
      "docs": [
        "Crank: once every committer revealed or the reveal window closed. Missing reveals lose miss_bps of their bond to the Review",
        "Fund; two agreeing reveals vote (grade attested); a split opens a third round; the fee goes to the clerks whose reveals opened",
        "(fee / 2 each, fee / 3 after a split). Remaining accounts: the committers' Clerk accounts in commit order."
      ],
      "discriminator": [
        36,
        146,
        167,
        174,
        227,
        157,
        188,
        192
      ],
      "accounts": [
        {
          "name": "cranker",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "reviewFund",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        }
      ]
    },
    {
      "name": "takeSeat",
      "docs": [
        "The phase's designated clerk commits sha256(salt) for a sealed seat before calling the model (FF-01; one Take per clerk per",
        "seat, never replaced). Remaining accounts: the provider's roll page 0 and the page holding the phase's index."
      ],
      "discriminator": [
        7,
        166,
        54,
        232,
        71,
        160,
        121,
        122
      ],
      "accounts": [
        {
          "name": "key",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "key"
              }
            ]
          }
        },
        {
          "name": "take",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        },
        {
          "name": "saltHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "tally",
      "docs": [
        "Crank: when every seat is resolved or the answer window ended (attested seats settled first). Writes the Finding under the",
        "standard over the full bench weight; refunds what no seat earned (the finding bond and a callback's crank stay)."
      ],
      "discriminator": [
        152,
        106,
        131,
        171,
        155,
        62,
        41,
        7
      ],
      "accounts": [
        {
          "name": "cranker",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "reviewFund",
          "writable": true
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "finding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "payer",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "tallyReview",
      "docs": [
        "Crank: the Full Court's finding against the bench's. Overturned only when the court finds an option and it differs: the",
        "reviewer gets the stake, the unused court fees, and min(court fees spent + reward, finding bond + this case's own Review Fund",
        "inflow), the bond first (FF-02). Upheld: the stake goes upheld_clerk_bps to the bench's voting clerks (remaining accounts,",
        "in seat order), the rest to the Review Fund. No court finding: the stake back, the bench's finding stands. Final at once."
      ],
      "discriminator": [
        16,
        53,
        131,
        241,
        48,
        232,
        4,
        105
      ],
      "accounts": [
        {
          "name": "cranker",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "finding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "reviewFund",
          "writable": true
        },
        {
          "name": "reviewer",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "topUpBond",
      "docs": [
        "FZ-17: add to the bond (an attested clerk, or one whose bond a miss or a redraw lowered)."
      ],
      "discriminator": [
        110,
        37,
        8,
        119,
        210,
        231,
        202,
        197
      ],
      "accounts": [
        {
          "name": "key",
          "writable": true,
          "signer": true
        },
        {
          "name": "clerk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  101,
                  114,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "key"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "voidFaultedSeat",
      "docs": [
        "Anyone (FF-13): a counted sealed seat whose Apostille notary was later faulted at or before its batch loses its vote before the",
        "finding is final (the clerk keeps its fee: the fault is the notary's). Pass Apostille's Notary account of that seat."
      ],
      "discriminator": [
        63,
        200,
        208,
        189,
        193,
        90,
        11,
        146
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "case",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  115,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "case.asker",
                "account": "case"
              },
              {
                "kind": "account",
                "path": "case.nonce",
                "account": "case"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "finding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "case"
              }
            ]
          }
        },
        {
          "name": "apostilleProgram"
        },
        {
          "name": "notary"
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        }
      ]
    },
    {
      "name": "withdrawTreasury",
      "discriminator": [
        40,
        63,
        122,
        158,
        144,
        216,
        83,
        96
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "dev",
          "writable": true,
          "relations": [
            "config"
          ]
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "writeAnswer",
      "discriminator": [
        229,
        79,
        107,
        103,
        29,
        50,
        93,
        119
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "case"
        },
        {
          "name": "buffer",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        },
        {
          "name": "offset",
          "type": "u32"
        },
        {
          "name": "bytes",
          "type": "bytes"
        }
      ]
    },
    {
      "name": "writeRecord",
      "discriminator": [
        93,
        157,
        43,
        93,
        131,
        228,
        111,
        131
      ],
      "accounts": [
        {
          "name": "asker",
          "signer": true
        },
        {
          "name": "record",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": "u64"
        },
        {
          "name": "offset",
          "type": "u32"
        },
        {
          "name": "bytes",
          "type": "bytes"
        }
      ]
    },
    {
      "name": "writeTemplate",
      "discriminator": [
        184,
        247,
        213,
        136,
        76,
        252,
        19,
        17
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "template",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "offset",
          "type": "u32"
        },
        {
          "name": "bytes",
          "type": "bytes"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "bench",
      "discriminator": [
        186,
        90,
        238,
        39,
        87,
        3,
        95,
        166
      ]
    },
    {
      "name": "case",
      "discriminator": [
        24,
        222,
        147,
        26,
        60,
        162,
        154,
        176
      ]
    },
    {
      "name": "clerk",
      "discriminator": [
        14,
        27,
        56,
        108,
        102,
        104,
        250,
        54
      ]
    },
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "finding",
      "discriminator": [
        207,
        23,
        56,
        14,
        197,
        170,
        203,
        34
      ]
    },
    {
      "name": "pool",
      "discriminator": [
        241,
        154,
        109,
        4,
        17,
        177,
        109,
        188
      ]
    },
    {
      "name": "review",
      "discriminator": [
        124,
        63,
        203,
        215,
        226,
        30,
        222,
        15
      ]
    },
    {
      "name": "rollPage",
      "discriminator": [
        235,
        155,
        6,
        28,
        177,
        197,
        65,
        97
      ]
    },
    {
      "name": "take",
      "discriminator": [
        20,
        19,
        31,
        208,
        66,
        122,
        119,
        187
      ]
    },
    {
      "name": "template",
      "discriminator": [
        43,
        26,
        88,
        69,
        69,
        96,
        9,
        79
      ]
    }
  ],
  "events": [
    {
      "name": "attestedCommitted",
      "discriminator": [
        141,
        134,
        80,
        159,
        232,
        54,
        127,
        121
      ]
    },
    {
      "name": "attestedRevealed",
      "discriminator": [
        96,
        246,
        217,
        72,
        149,
        180,
        106,
        149
      ]
    },
    {
      "name": "attestedSettled",
      "discriminator": [
        223,
        103,
        108,
        167,
        235,
        195,
        244,
        68
      ]
    },
    {
      "name": "benchActivated",
      "discriminator": [
        26,
        99,
        140,
        92,
        180,
        226,
        126,
        31
      ]
    },
    {
      "name": "benchProposed",
      "discriminator": [
        160,
        228,
        41,
        202,
        91,
        125,
        33,
        91
      ]
    },
    {
      "name": "benchRetired",
      "discriminator": [
        230,
        199,
        223,
        104,
        186,
        147,
        193,
        165
      ]
    },
    {
      "name": "callbackFired",
      "discriminator": [
        108,
        238,
        201,
        32,
        179,
        249,
        73,
        27
      ]
    },
    {
      "name": "caseAsked",
      "discriminator": [
        72,
        104,
        75,
        140,
        253,
        122,
        194,
        130
      ]
    },
    {
      "name": "caseClosed",
      "discriminator": [
        155,
        33,
        190,
        254,
        254,
        55,
        184,
        117
      ]
    },
    {
      "name": "caseTallied",
      "discriminator": [
        167,
        209,
        88,
        38,
        235,
        89,
        37,
        69
      ]
    },
    {
      "name": "cherryPickProven",
      "discriminator": [
        43,
        26,
        49,
        68,
        119,
        233,
        139,
        153
      ]
    },
    {
      "name": "cited",
      "discriminator": [
        194,
        241,
        216,
        52,
        119,
        76,
        227,
        71
      ]
    },
    {
      "name": "clerkCapsSet",
      "discriminator": [
        148,
        129,
        152,
        83,
        64,
        242,
        20,
        208
      ]
    },
    {
      "name": "clerkClaimed",
      "discriminator": [
        84,
        156,
        146,
        220,
        242,
        26,
        47,
        43
      ]
    },
    {
      "name": "clerkExitRequested",
      "discriminator": [
        123,
        192,
        229,
        248,
        193,
        6,
        10,
        8
      ]
    },
    {
      "name": "clerkExited",
      "discriminator": [
        66,
        149,
        240,
        207,
        118,
        241,
        226,
        117
      ]
    },
    {
      "name": "clerkRegistered",
      "discriminator": [
        226,
        213,
        116,
        200,
        236,
        57,
        35,
        170
      ]
    },
    {
      "name": "closingBegun",
      "discriminator": [
        3,
        21,
        199,
        214,
        209,
        212,
        107,
        91
      ]
    },
    {
      "name": "configInitialized",
      "discriminator": [
        181,
        49,
        200,
        156,
        19,
        167,
        178,
        91
      ]
    },
    {
      "name": "findingRetallied",
      "discriminator": [
        132,
        152,
        111,
        212,
        197,
        125,
        34,
        56
      ]
    },
    {
      "name": "paramsSet",
      "discriminator": [
        57,
        111,
        33,
        252,
        120,
        76,
        98,
        245
      ]
    },
    {
      "name": "pausedSet",
      "discriminator": [
        171,
        125,
        127,
        156,
        233,
        81,
        68,
        66
      ]
    },
    {
      "name": "refunded",
      "discriminator": [
        35,
        103,
        149,
        246,
        196,
        123,
        221,
        99
      ]
    },
    {
      "name": "releaseCharged",
      "discriminator": [
        50,
        147,
        183,
        217,
        198,
        35,
        8,
        188
      ]
    },
    {
      "name": "releaseProven",
      "discriminator": [
        27,
        183,
        153,
        52,
        44,
        243,
        161,
        121
      ]
    },
    {
      "name": "releaseRevealed",
      "discriminator": [
        76,
        66,
        136,
        38,
        93,
        222,
        49,
        2
      ]
    },
    {
      "name": "reviewRequested",
      "discriminator": [
        138,
        245,
        234,
        140,
        80,
        2,
        101,
        150
      ]
    },
    {
      "name": "reviewTallied",
      "discriminator": [
        68,
        107,
        174,
        183,
        82,
        174,
        41,
        179
      ]
    },
    {
      "name": "rollEntryFreed",
      "discriminator": [
        108,
        23,
        168,
        194,
        113,
        121,
        188,
        105
      ]
    },
    {
      "name": "rollOpened",
      "discriminator": [
        8,
        70,
        246,
        94,
        103,
        180,
        134,
        43
      ]
    },
    {
      "name": "rootMintSet",
      "discriminator": [
        150,
        28,
        6,
        71,
        134,
        19,
        215,
        122
      ]
    },
    {
      "name": "sealedAnswerPosted",
      "discriminator": [
        144,
        6,
        24,
        175,
        46,
        32,
        160,
        158
      ]
    },
    {
      "name": "seatPaid",
      "discriminator": [
        64,
        231,
        2,
        170,
        205,
        29,
        146,
        57
      ]
    },
    {
      "name": "seatRedesignated",
      "discriminator": [
        220,
        210,
        167,
        40,
        179,
        1,
        36,
        211
      ]
    },
    {
      "name": "seatReleased",
      "discriminator": [
        182,
        244,
        54,
        130,
        160,
        170,
        128,
        232
      ]
    },
    {
      "name": "seatTaken",
      "discriminator": [
        175,
        78,
        124,
        103,
        251,
        182,
        225,
        198
      ]
    },
    {
      "name": "seatVoided",
      "discriminator": [
        4,
        28,
        158,
        177,
        151,
        88,
        66,
        139
      ]
    },
    {
      "name": "seatsAssigned",
      "discriminator": [
        110,
        250,
        59,
        119,
        90,
        149,
        150,
        243
      ]
    },
    {
      "name": "templateActivated",
      "discriminator": [
        244,
        222,
        178,
        90,
        23,
        166,
        104,
        162
      ]
    },
    {
      "name": "templateProposed",
      "discriminator": [
        160,
        185,
        6,
        16,
        138,
        132,
        125,
        240
      ]
    },
    {
      "name": "templateRetired",
      "discriminator": [
        25,
        160,
        126,
        244,
        25,
        27,
        23,
        35
      ]
    },
    {
      "name": "treasuryWithdrawn",
      "discriminator": [
        143,
        181,
        157,
        169,
        87,
        155,
        170,
        46
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "notUpgradeAuthority",
      "msg": "only the program's upgrade authority runs init_config"
    },
    {
      "code": 6001,
      "name": "notAdmin",
      "msg": "admin only"
    },
    {
      "code": 6002,
      "name": "badParams",
      "msg": "parameters outside their hard caps"
    },
    {
      "code": 6003,
      "name": "paused",
      "msg": "paused"
    },
    {
      "code": 6004,
      "name": "closing",
      "msg": "the program is closing"
    },
    {
      "code": 6005,
      "name": "notClosing",
      "msg": "only while closing"
    },
    {
      "code": 6006,
      "name": "overflow",
      "msg": "arithmetic overflow"
    },
    {
      "code": 6007,
      "name": "badMint",
      "msg": "not a token mint"
    },
    {
      "code": 6008,
      "name": "badTemplate",
      "msg": "bad template (sizes, provider, endpoint or hash)"
    },
    {
      "code": 6009,
      "name": "templateState",
      "msg": "the template is not in the state this needs"
    },
    {
      "code": 6010,
      "name": "tooEarly",
      "msg": "too early: the notice delay has not passed"
    },
    {
      "code": 6011,
      "name": "badBench",
      "msg": "bad bench (seats, weights, fees, grade, mode or min_seats)"
    },
    {
      "code": 6012,
      "name": "benchState",
      "msg": "the bench is not in the state this needs"
    },
    {
      "code": 6013,
      "name": "badProvider",
      "msg": "bad provider id"
    },
    {
      "code": 6014,
      "name": "badRoll",
      "msg": "bad roll page (address, provider or page)"
    },
    {
      "code": 6015,
      "name": "rollFull",
      "msg": "the roll is full or a page is missing"
    },
    {
      "code": 6016,
      "name": "missingRoll",
      "msg": "a roll page this needs was not passed"
    },
    {
      "code": 6017,
      "name": "lowBond",
      "msg": "bond below the parameter"
    },
    {
      "code": 6018,
      "name": "clerkState",
      "msg": "the clerk is not in the state this needs"
    },
    {
      "code": 6019,
      "name": "wrongClerk",
      "msg": "wrong clerk"
    },
    {
      "code": 6020,
      "name": "noCapability",
      "msg": "the clerk does not serve this provider"
    },
    {
      "code": 6021,
      "name": "badRecord",
      "msg": "bad record (layout, sizes, text rules or state)"
    },
    {
      "code": 6022,
      "name": "badText",
      "msg": "the record text breaks the rules (UTF-8, control bytes, fences)"
    },
    {
      "code": 6023,
      "name": "promptLength",
      "msg": "the prompt length does not match the record"
    },
    {
      "code": 6024,
      "name": "badWindow",
      "msg": "bad window"
    },
    {
      "code": 6025,
      "name": "badStandard",
      "msg": "bad standard"
    },
    {
      "code": 6026,
      "name": "badCallback",
      "msg": "bad callback"
    },
    {
      "code": 6027,
      "name": "caseState",
      "msg": "the case is not in the state this needs"
    },
    {
      "code": 6028,
      "name": "badSeat",
      "msg": "bad seat"
    },
    {
      "code": 6029,
      "name": "seatState",
      "msg": "the seat is not open"
    },
    {
      "code": 6030,
      "name": "windowOver",
      "msg": "the answer window is over"
    },
    {
      "code": 6031,
      "name": "windowOpen",
      "msg": "the answer window is still open"
    },
    {
      "code": 6032,
      "name": "notDesignated",
      "msg": "only the designated clerk answers in the designated window"
    },
    {
      "code": 6033,
      "name": "alreadyAssigned",
      "msg": "already assigned"
    },
    {
      "code": 6034,
      "name": "notAssigned",
      "msg": "not assigned yet"
    },
    {
      "code": 6035,
      "name": "badSlotHashes",
      "msg": "not the SlotHashes sysvar, or the draw slot is not in it yet"
    },
    {
      "code": 6036,
      "name": "badBuffer",
      "msg": "bad answer buffer"
    },
    {
      "code": 6037,
      "name": "wrongApostille",
      "msg": "the CPI target is not the configured Apostille program"
    },
    {
      "code": 6038,
      "name": "noReturn",
      "msg": "no return data from the Apostille program"
    },
    {
      "code": 6039,
      "name": "policy",
      "msg": "the sealed receipt does not meet the bench (grade, notary, witnesses, error flag)"
    },
    {
      "code": 6040,
      "name": "wrongModel",
      "msg": "the receipt is for another provider, endpoint or model than the template"
    },
    {
      "code": 6041,
      "name": "wrongRequest",
      "msg": "the request commit is not this seat's request"
    },
    {
      "code": 6042,
      "name": "wrongResponse",
      "msg": "the response bytes do not match the receipt"
    },
    {
      "code": 6043,
      "name": "responseTooLong",
      "msg": "the response is longer than allowed"
    },
    {
      "code": 6044,
      "name": "notOk",
      "msg": "not a complete status-200 answer"
    },
    {
      "code": 6045,
      "name": "notStopped",
      "msg": "the answer did not stop normally"
    },
    {
      "code": 6046,
      "name": "noAnswer",
      "msg": "the reply does not open with the finding exactly once"
    },
    {
      "code": 6047,
      "name": "badLetter",
      "msg": "the reply's letter is not one of the case's options"
    },
    {
      "code": 6048,
      "name": "notAttested",
      "msg": "this bench does not take attested seats now"
    },
    {
      "code": 6049,
      "name": "committed",
      "msg": "already committed, or the seat has all its commits"
    },
    {
      "code": 6050,
      "name": "revealWindow",
      "msg": "reveals are not open, or closed"
    },
    {
      "code": 6051,
      "name": "badReveal",
      "msg": "the reveal does not open the commit"
    },
    {
      "code": 6052,
      "name": "nothingToSettle",
      "msg": "nothing to settle yet"
    },
    {
      "code": 6053,
      "name": "settleFirst",
      "msg": "an attested seat must be settled first"
    },
    {
      "code": 6054,
      "name": "reviewWindow",
      "msg": "the review window is closed, or a review exists"
    },
    {
      "code": 6055,
      "name": "noReviewBench",
      "msg": "this case has no review bench"
    },
    {
      "code": 6056,
      "name": "reviewState",
      "msg": "the review is not in the state this needs"
    },
    {
      "code": 6057,
      "name": "notFinal",
      "msg": "not final yet"
    },
    {
      "code": 6058,
      "name": "notACherryPick",
      "msg": "the earlier receipt does not prove a cherry-pick"
    },
    {
      "code": 6059,
      "name": "wrongAccount",
      "msg": "wrong account"
    },
    {
      "code": 6060,
      "name": "callbackState",
      "msg": "the callback already ran or is not set"
    },
    {
      "code": 6061,
      "name": "accountsOpen",
      "msg": "open accounts remain"
    },
    {
      "code": 6062,
      "name": "timing",
      "msg": "the sealed call started too close to the take, or the post came too soon after the call"
    },
    {
      "code": 6063,
      "name": "wrongRecipient",
      "msg": "wrong recipient"
    },
    {
      "code": 6064,
      "name": "releaseState",
      "msg": "the release is not in the state this needs (not released, already revealed or already charged)"
    }
  ],
  "types": [
    {
      "name": "attestedCommitted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "commit",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "attestedRevealed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "reasonsHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "attestedSettled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "outcome",
            "docs": [
              "0 voted, 1 split (a third clerk is designated by phase), 2 no vote"
            ],
            "type": "u8"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "missed",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "toFund",
            "type": "u64"
          },
          {
            "name": "cranker",
            "type": "pubkey"
          },
          {
            "name": "crankFee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "bench",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "id",
            "type": "u16"
          },
          {
            "name": "name",
            "type": "bytes"
          },
          {
            "name": "seats",
            "type": {
              "vec": {
                "defined": {
                  "name": "benchSeat"
                }
              }
            }
          },
          {
            "name": "minGrade",
            "docs": [
              "Apostille grade floor of sealed seats (0 B, 1 A, 2 A+)"
            ],
            "type": "u8"
          },
          {
            "name": "mode",
            "type": "u8"
          },
          {
            "name": "minSeats",
            "type": "u8"
          },
          {
            "name": "requireWitnessed",
            "type": "bool"
          },
          {
            "name": "reviewBench",
            "docs": [
              "the bench a review of this bench's cases goes to (NO_BENCH: no review)"
            ],
            "type": "u16"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "activeAfterSlot",
            "type": "u64"
          },
          {
            "name": "cases",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "benchActivated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "benchId",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "benchProposed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "benchId",
            "type": "u16"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "templates",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "weights",
            "type": {
              "vec": "u16"
            }
          },
          {
            "name": "seatFees",
            "type": {
              "vec": "u64"
            }
          },
          {
            "name": "minGrade",
            "type": "u8"
          },
          {
            "name": "mode",
            "type": "u8"
          },
          {
            "name": "minSeats",
            "type": "u8"
          },
          {
            "name": "requireWitnessed",
            "type": "bool"
          },
          {
            "name": "reviewBench",
            "type": "u16"
          },
          {
            "name": "activeAfterSlot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "benchRetired",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "benchId",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "benchSeat",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "template",
            "type": "pubkey"
          },
          {
            "name": "provider",
            "type": "u16"
          },
          {
            "name": "weight",
            "type": "u16"
          },
          {
            "name": "fee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "callbackFired",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "program",
            "type": "pubkey"
          },
          {
            "name": "ok",
            "type": "bool"
          },
          {
            "name": "cranker",
            "type": "pubkey"
          },
          {
            "name": "crankFee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "callbackSpec",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "program",
            "type": "pubkey"
          },
          {
            "name": "accounts",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "writable",
            "docs": [
              "bit i: accounts[i] is writable"
            ],
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "case",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "asker",
            "type": "pubkey"
          },
          {
            "name": "payer",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "record",
            "type": "pubkey"
          },
          {
            "name": "recordHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "bench",
            "type": "u16"
          },
          {
            "name": "standard",
            "type": "u8"
          },
          {
            "name": "mode",
            "type": "u8"
          },
          {
            "name": "nOptions",
            "type": "u8"
          },
          {
            "name": "minSeats",
            "type": "u8"
          },
          {
            "name": "minGrade",
            "type": "u8"
          },
          {
            "name": "requireWitnessed",
            "type": "bool"
          },
          {
            "name": "reviewBench",
            "type": "u16"
          },
          {
            "name": "askSlot",
            "type": "u64"
          },
          {
            "name": "assignedSlot",
            "type": "u64"
          },
          {
            "name": "answerEndSlot",
            "type": "u64"
          },
          {
            "name": "reviewSlots",
            "type": "u64"
          },
          {
            "name": "crankFee",
            "docs": [
              "A2-12: the parameters a case lives by, fixed at ask"
            ],
            "type": "u64"
          },
          {
            "name": "designatedSlots",
            "type": "u64"
          },
          {
            "name": "revealSlots",
            "type": "u64"
          },
          {
            "name": "seatFees",
            "type": "u64"
          },
          {
            "name": "courtFee",
            "type": "u64"
          },
          {
            "name": "toFund",
            "docs": [
              "this case's own inflow to the Review Fund (the most the fund ever pays out for it, FF-02)"
            ],
            "type": "u64"
          },
          {
            "name": "findingBond",
            "docs": [
              "FF-02: escrowed with a review window, back at close unless overturned"
            ],
            "type": "u64"
          },
          {
            "name": "exempt",
            "type": "bool"
          },
          {
            "name": "seed",
            "docs": [
              "the draw seed (SlotHashes of ask_slot + 2, FF-06), set by `assign`"
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "seed0",
            "docs": [
              "the newest SlotHashes entry at ask: the late fallback seed is sha256(\"FOF-SEED-LATE\" ‖ seed0 ‖ case) (FF-25)"
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "escrow",
            "docs": [
              "lamports above rent this case holds for seats, cranks and refunds"
            ],
            "type": "u64"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "callback",
            "type": {
              "option": {
                "defined": {
                  "name": "callbackSpec"
                }
              }
            }
          },
          {
            "name": "callbackDone",
            "type": "bool"
          },
          {
            "name": "review",
            "type": "pubkey"
          },
          {
            "name": "seats",
            "type": {
              "vec": {
                "defined": {
                  "name": "seat"
                }
              }
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "caseAsked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "asker",
            "type": "pubkey"
          },
          {
            "name": "payer",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "record",
            "type": "pubkey"
          },
          {
            "name": "recordHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "benchId",
            "type": "u16"
          },
          {
            "name": "standard",
            "type": "u8"
          },
          {
            "name": "nOptions",
            "type": "u8"
          },
          {
            "name": "seats",
            "type": "u8"
          },
          {
            "name": "mode",
            "type": "u8"
          },
          {
            "name": "answerEndSlot",
            "type": "u64"
          },
          {
            "name": "reviewSlots",
            "type": "u64"
          },
          {
            "name": "seatFees",
            "type": "u64"
          },
          {
            "name": "courtFee",
            "type": "u64"
          },
          {
            "name": "findingBond",
            "type": "u64"
          },
          {
            "name": "feeExempt",
            "type": "bool"
          },
          {
            "name": "callback",
            "type": {
              "option": "pubkey"
            }
          }
        ]
      }
    },
    {
      "name": "caseClosed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "rentTo",
            "type": "pubkey"
          },
          {
            "name": "returned",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "caseTallied",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "finding",
            "type": "pubkey"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "standard",
            "type": "u8"
          },
          {
            "name": "weights",
            "type": {
              "array": [
                "u32",
                6
              ]
            }
          },
          {
            "name": "seatedWeight",
            "type": "u32"
          },
          {
            "name": "totalWeight",
            "type": "u32"
          },
          {
            "name": "answered",
            "type": "u8"
          },
          {
            "name": "lowestGrade",
            "type": "u8"
          },
          {
            "name": "provisionalSlot",
            "type": "u64"
          },
          {
            "name": "finalAfterSlot",
            "type": "u64"
          },
          {
            "name": "refunded",
            "type": "u64"
          },
          {
            "name": "cranker",
            "type": "pubkey"
          },
          {
            "name": "crankFee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "cherryPickProven",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "prover",
            "type": "pubkey"
          },
          {
            "name": "countedLeaf",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "earlierLeaf",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "earlierNotary",
            "type": "pubkey"
          },
          {
            "name": "earlierBatchSeq",
            "type": "u64"
          },
          {
            "name": "earlierLeafIndex",
            "type": "u32"
          },
          {
            "name": "slashed",
            "docs": [
              "true: a cherry pick (Grade A evidence, streamed or another letter): slashed; false: a redraw: the vote void, no slash"
            ],
            "type": "bool"
          },
          {
            "name": "toProver",
            "type": "u64"
          },
          {
            "name": "toFund",
            "type": "u64"
          },
          {
            "name": "refunded",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "cited",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "finding",
            "type": "pubkey"
          },
          {
            "name": "by",
            "type": "pubkey"
          },
          {
            "name": "cpi",
            "type": "bool"
          },
          {
            "name": "status",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "clerk",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "key",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "docs": [
              "gets the bond and the earnings"
            ],
            "type": "pubkey"
          },
          {
            "name": "bond",
            "type": "u64"
          },
          {
            "name": "unclaimed",
            "type": "u64"
          },
          {
            "name": "earned",
            "type": "u64"
          },
          {
            "name": "answered",
            "type": "u64"
          },
          {
            "name": "caps",
            "docs": [
              "providers served: bit i = provider id i"
            ],
            "type": "u16"
          },
          {
            "name": "region",
            "docs": [
              "self-declared region (shown as such)"
            ],
            "type": "u16"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "exitAfterSlot",
            "type": "u64"
          },
          {
            "name": "cheats",
            "type": "u32"
          },
          {
            "name": "misses",
            "type": "u32"
          },
          {
            "name": "rollPos",
            "docs": [
              "its entry in each provider's roll (NO_POS until it first joins; kept for life, FF-38; on the roll now = caps bit)"
            ],
            "type": {
              "array": [
                "u32",
                8
              ]
            }
          },
          {
            "name": "registeredSlot",
            "type": "u64"
          },
          {
            "name": "lockedUntil",
            "docs": [
              "FF-14: no exit before every counted answer's case can no longer be reviewed or proven (answer end + review window + exit)"
            ],
            "type": "u64"
          },
          {
            "name": "capSlot",
            "docs": [
              "A2-01: the last set_cap per provider; a clerk changes a provider's roll at most once per CAP_GAP slots"
            ],
            "type": {
              "array": [
                "u64",
                8
              ]
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "clerkCapsSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "caps",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "clerkClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "to",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "clerkExitRequested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "exitAfterSlot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "clerkExited",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "bondReturned",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "clerkRegistered",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "bond",
            "type": "u64"
          },
          {
            "name": "region",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "closingBegun",
      "type": {
        "kind": "struct",
        "fields": []
      }
    },
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "dev",
            "docs": [
              "where the treasury, the pools and every rent of ours go"
            ],
            "type": "pubkey"
          },
          {
            "name": "apostilleProgram",
            "type": "pubkey"
          },
          {
            "name": "domain",
            "docs": [
              "the cluster's genesis hash (set at init_config): bound into every seat salt (FF-17)"
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "rootMint",
            "type": "pubkey"
          },
          {
            "name": "rootDecimals",
            "type": "u8"
          },
          {
            "name": "paused",
            "type": "u8"
          },
          {
            "name": "closing",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "params",
            "type": {
              "defined": {
                "name": "params"
              }
            }
          },
          {
            "name": "counters",
            "type": {
              "defined": {
                "name": "counters"
              }
            }
          }
        ]
      }
    },
    {
      "name": "configInitialized",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "dev",
            "type": "pubkey"
          },
          {
            "name": "apostilleProgram",
            "type": "pubkey"
          },
          {
            "name": "domain",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "counters",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "cases",
            "type": "u64"
          },
          {
            "name": "openCases",
            "type": "u64"
          },
          {
            "name": "findings",
            "type": "u64"
          },
          {
            "name": "noFindings",
            "type": "u64"
          },
          {
            "name": "seatsSealedA",
            "type": "u64"
          },
          {
            "name": "seatsSealedB",
            "type": "u64"
          },
          {
            "name": "seatsAttested",
            "type": "u64"
          },
          {
            "name": "seatsVoid",
            "type": "u64"
          },
          {
            "name": "lamportsToClerks",
            "type": "u64"
          },
          {
            "name": "reviews",
            "type": "u64"
          },
          {
            "name": "overturned",
            "type": "u64"
          },
          {
            "name": "cites",
            "type": "u64"
          },
          {
            "name": "cheats",
            "type": "u64"
          },
          {
            "name": "misses",
            "type": "u64"
          },
          {
            "name": "refunded",
            "type": "u64"
          },
          {
            "name": "reviewFundPaid",
            "type": "u64"
          },
          {
            "name": "clerks",
            "docs": [
              "open accounts (close_config needs every one at zero)"
            ],
            "type": "u64"
          },
          {
            "name": "templates",
            "type": "u64"
          },
          {
            "name": "benches",
            "type": "u64"
          },
          {
            "name": "rolls",
            "type": "u64"
          },
          {
            "name": "records",
            "type": "u64"
          },
          {
            "name": "findingAccounts",
            "type": "u64"
          },
          {
            "name": "buffers",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "finding",
      "docs": [
        "What programs read (`[\"finding\", case]`): small and fixed."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "asker",
            "type": "pubkey"
          },
          {
            "name": "option",
            "docs": [
              "the option index (0 = A ..), NONE when no finding"
            ],
            "type": "u8"
          },
          {
            "name": "standard",
            "type": "u8"
          },
          {
            "name": "status",
            "docs": [
              "F_PENDING until tally, then provisional / final / overturned / no_finding; a provisional (or no_finding) finding with no",
              "review pending is final once the slot reaches final_after_slot (`finding_of` and the crate's `is_final` say so)"
            ],
            "type": "u8"
          },
          {
            "name": "votes",
            "type": {
              "array": [
                "u32",
                6
              ]
            }
          },
          {
            "name": "seatedWeight",
            "type": "u32"
          },
          {
            "name": "answered",
            "type": "u8"
          },
          {
            "name": "seats",
            "type": "u8"
          },
          {
            "name": "grade",
            "docs": [
              "the lowest grade among the voting seats (0 attested, 1 sealed B, 2 sealed A, 3 sealed A+; NONE when none voted)"
            ],
            "type": "u8"
          },
          {
            "name": "bench",
            "type": "u16"
          },
          {
            "name": "provisionalSlot",
            "type": "u64"
          },
          {
            "name": "finalAfterSlot",
            "type": "u64"
          },
          {
            "name": "reviewPending",
            "type": "bool"
          },
          {
            "name": "originalOption",
            "docs": [
              "the bench's option before an overturn (NONE otherwise)"
            ],
            "type": "u8"
          },
          {
            "name": "payer",
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "findingRetallied",
      "docs": [
        "A provisional finding re-tallied after a seat lost its vote (cherry pick, redraw, faulted notary)"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "votes",
            "type": {
              "array": [
                "u32",
                6
              ]
            }
          },
          {
            "name": "answered",
            "type": "u8"
          },
          {
            "name": "grade",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "params",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "courtFeeBps",
            "docs": [
              "court fee on seat fees (launch 1,000, cap 2,000)"
            ],
            "type": "u16"
          },
          {
            "name": "reviewFundShareBps",
            "docs": [
              "the Review Fund's share of the court fee (6,000; 5,000..=10,000), the treasury takes the rest"
            ],
            "type": "u16"
          },
          {
            "name": "holderThreshold",
            "docs": [
              "whole root-coin tokens a payer's token account must hold to pay no court fee (1,000,000)"
            ],
            "type": "u64"
          },
          {
            "name": "crankFee",
            "docs": [
              "lamports per crank call, paid from the case escrow (20,000; cap 100,000)"
            ],
            "type": "u64"
          },
          {
            "name": "clerkBondSealed",
            "docs": [
              "least bond to answer sealed seats (0.1 SOL; 0.1..=100 SOL)"
            ],
            "type": "u64"
          },
          {
            "name": "clerkBondAttested",
            "docs": [
              "least bond to answer attested seats (0.5 SOL; 0.5..=100 SOL)"
            ],
            "type": "u64"
          },
          {
            "name": "designatedSlots",
            "docs": [
              "the length of a designation phase (750; floor 750 = Apostille's max_merge_slots 600 + margin, FF-08; <= 9,000)"
            ],
            "type": "u64"
          },
          {
            "name": "revealSlots",
            "docs": [
              "slots to reveal after the attested commits close (600; floor 600, <= 9,000)"
            ],
            "type": "u64"
          },
          {
            "name": "noticeDelay",
            "docs": [
              "public notice before a template or bench is active (216,000; floor 216,000)"
            ],
            "type": "u64"
          },
          {
            "name": "exitSlots",
            "docs": [
              "slots between an exit request and the bond's return (9,000; floor 9,000)"
            ],
            "type": "u64"
          },
          {
            "name": "cheatBps",
            "docs": [
              "share of a cherry-picking clerk's bond slashed (5,000; 1,000..=10,000) and the prover's cap (1 SOL; <= 10 SOL)"
            ],
            "type": "u16"
          },
          {
            "name": "cheatCap",
            "type": "u64"
          },
          {
            "name": "missBps",
            "docs": [
              "share of the bond slashed for a missed attested reveal (1,000; <= 5,000)"
            ],
            "type": "u16"
          },
          {
            "name": "reviewStakeMin",
            "docs": [
              "review stake = max(review_stake_min, case fees * review_stake_mult_bps / 10,000) (0.05 SOL; 20,000)"
            ],
            "type": "u64"
          },
          {
            "name": "reviewStakeMultBps",
            "type": "u32"
          },
          {
            "name": "rewardBps",
            "docs": [
              "overturn reward = min(fund * reward_bps, reward_court_mult * court fee, reward_cap) (200; 20; 1 SOL)"
            ],
            "type": "u16"
          },
          {
            "name": "rewardCourtMult",
            "type": "u16"
          },
          {
            "name": "rewardCap",
            "type": "u64"
          },
          {
            "name": "upheldClerkBps",
            "docs": [
              "share of an upheld review's stake to the bench's clerks (5,000), the Review Fund takes the rest"
            ],
            "type": "u16"
          },
          {
            "name": "findingBondMin",
            "docs": [
              "FF-02: the finding bond escrowed with a review window = max(finding_bond_min, seat fees * finding_bond_bps / 10,000)",
              "(0.01 SOL; 10,000), back at close unless the finding is overturned"
            ],
            "type": "u64"
          },
          {
            "name": "findingBondBps",
            "type": "u32"
          },
          {
            "name": "minAnswerSlots",
            "docs": [
              "answer window bounds (3,000..=216,000; floor 2,600, 3,100 for witnessed benches, FF-08/R2-06) and review window bound (<= 216,000)"
            ],
            "type": "u64"
          },
          {
            "name": "maxAnswerSlots",
            "type": "u64"
          },
          {
            "name": "maxReviewSlots",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "paramsSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "by",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "pausedSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "flags",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "pool",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "inflow",
            "type": "u64"
          },
          {
            "name": "outflow",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "refunded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "to",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "reason",
            "docs": [
              "1 unanswered seats and unused cranks, 2 cherry-pick clawback, 3 review deposit, 4 finding bond, 5 wind-down"
            ],
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "releaseCharged",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "toFund",
            "type": "u64"
          },
          {
            "name": "cranker",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "releaseProven",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "prover",
            "type": "pubkey"
          },
          {
            "name": "leaf",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "toProver",
            "type": "u64"
          },
          {
            "name": "toFund",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "releaseRevealed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "releasedSlot",
            "type": "u64"
          },
          {
            "name": "salt",
            "docs": [
              "the revealed salt: hunters can check every receipt under this seat commit"
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "review",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "reviewer",
            "type": "pubkey"
          },
          {
            "name": "bench",
            "type": "u16"
          },
          {
            "name": "stake",
            "type": "u64"
          },
          {
            "name": "courtFees",
            "type": "u64"
          },
          {
            "name": "escrow",
            "docs": [
              "lamports above rent held for the court's seats, cranks and the stake"
            ],
            "type": "u64"
          },
          {
            "name": "requestSlot",
            "type": "u64"
          },
          {
            "name": "assignedSlot",
            "type": "u64"
          },
          {
            "name": "answerEndSlot",
            "type": "u64"
          },
          {
            "name": "seed",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "seed0",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "mode",
            "type": "u8"
          },
          {
            "name": "minSeats",
            "type": "u8"
          },
          {
            "name": "minGrade",
            "type": "u8"
          },
          {
            "name": "requireWitnessed",
            "type": "bool"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "overturned",
            "type": "bool"
          },
          {
            "name": "seats",
            "type": {
              "vec": {
                "defined": {
                  "name": "seat"
                }
              }
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "reviewRequested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "review",
            "type": "pubkey"
          },
          {
            "name": "reviewer",
            "type": "pubkey"
          },
          {
            "name": "deposit",
            "type": "u64"
          },
          {
            "name": "stake",
            "type": "u64"
          },
          {
            "name": "courtBench",
            "type": "u16"
          },
          {
            "name": "seats",
            "type": "u8"
          },
          {
            "name": "answerEndSlot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "reviewTallied",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "review",
            "type": "pubkey"
          },
          {
            "name": "originalOption",
            "type": "u8"
          },
          {
            "name": "courtOption",
            "type": "u8"
          },
          {
            "name": "overturned",
            "type": "bool"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "weights",
            "type": {
              "array": [
                "u32",
                6
              ]
            }
          },
          {
            "name": "reward",
            "type": "u64"
          },
          {
            "name": "paidFromBond",
            "type": "u64"
          },
          {
            "name": "paidFromFund",
            "type": "u64"
          },
          {
            "name": "stakeToClerks",
            "type": "u64"
          },
          {
            "name": "stakeToFund",
            "type": "u64"
          },
          {
            "name": "refundToReviewer",
            "type": "u64"
          },
          {
            "name": "cranker",
            "type": "pubkey"
          },
          {
            "name": "crankFee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "rollEntryFreed",
      "docs": [
        "R5-01: an exited clerk's roll entry went on its roll's free list (the next first join takes it)"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "provider",
            "type": "u16"
          },
          {
            "name": "pos",
            "type": "u32"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "rollOpened",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "provider",
            "type": "u16"
          },
          {
            "name": "page",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "rollPage",
      "docs": [
        "A page of a provider's dense clerk list (`[\"roll\", u16 provider, u16 page]`); page 0 also holds the total. Read and written in",
        "place at fixed offsets (ROLL_* below) so a draw touches 32 bytes, not the page."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "provider",
            "type": "u16"
          },
          {
            "name": "page",
            "type": "u16"
          },
          {
            "name": "len",
            "type": "u32"
          },
          {
            "name": "total",
            "type": "u32"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "pad",
            "type": {
              "array": [
                "u8",
                3
              ]
            }
          },
          {
            "name": "changedSlot",
            "docs": [
              "page 0: the slot of the last membership change (informational)"
            ],
            "type": "u32"
          },
          {
            "name": "free",
            "docs": [
              "page 0 (R5-01): the head of the free list (NO_POS = empty): the entries of clerks whose Clerk account closed (exit_clerk),",
              "taken by the next first join before the roll grows"
            ],
            "type": "u32"
          },
          {
            "name": "keys",
            "docs": [
              "entries never move (FF-36); a leave keeps the key (left != 0); a free entry (R5-01) holds [next free u32 LE ‖ 28 zero bytes]"
            ],
            "type": {
              "array": [
                {
                  "array": [
                    "u8",
                    32
                  ]
                },
                220
              ]
            }
          },
          {
            "name": "created",
            "docs": [
              "the slot each entry was created (appended; never changes): a draw for slot T counts the entries created before T"
            ],
            "type": {
              "array": [
                "u32",
                220
              ]
            }
          },
          {
            "name": "joined",
            "docs": [
              "the slot its clerk last joined (FF-38: one entry per clerk for life; a rejoin reuses it)"
            ],
            "type": {
              "array": [
                "u32",
                220
              ]
            }
          },
          {
            "name": "left",
            "docs": [
              "the slot its clerk left (0 = on the roll now)"
            ],
            "type": {
              "array": [
                "u32",
                220
              ]
            }
          }
        ]
      }
    },
    {
      "name": "rootMintSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "decimals",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "sealedAnswerPosted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "designated",
            "type": "bool"
          },
          {
            "name": "template",
            "type": "pubkey"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "grade",
            "type": "u8"
          },
          {
            "name": "notary",
            "type": "pubkey"
          },
          {
            "name": "batchSeq",
            "type": "u64"
          },
          {
            "name": "leafIndex",
            "type": "u32"
          },
          {
            "name": "leaf",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "beforeSlot",
            "type": "u64"
          },
          {
            "name": "witnessed",
            "type": "bool"
          },
          {
            "name": "salt",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "requestCommit",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "responseCommit",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "modelReportedHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "reasonsHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "usageIn",
            "type": "u32"
          },
          {
            "name": "usageOut",
            "type": "u32"
          }
        ]
      }
    },
    {
      "name": "seat",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "template",
            "type": "pubkey"
          },
          {
            "name": "provider",
            "type": "u16"
          },
          {
            "name": "weight",
            "type": "u16"
          },
          {
            "name": "fee",
            "type": "u64"
          },
          {
            "name": "drawn",
            "docs": [
              "phase-0 clerks drawn by `assign` (for the docket): [0] sealed / first attested, [1] second attested; [2] the third after a split"
            ],
            "type": {
              "array": [
                "pubkey",
                3
              ]
            }
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "taker",
            "docs": [
              "the clerk holding the seat (the latest take_seat) and the salt of the counted answer (stored at the post, for hunters)"
            ],
            "type": "pubkey"
          },
          {
            "name": "takenSlot",
            "type": "u64"
          },
          {
            "name": "salt",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "clerk",
            "docs": [
              "the clerk whose answer counts (sealed), or the first agreeing revealer (attested)"
            ],
            "type": "pubkey"
          },
          {
            "name": "option",
            "type": "u8"
          },
          {
            "name": "grade",
            "type": "u8"
          },
          {
            "name": "notary",
            "type": "pubkey"
          },
          {
            "name": "batchSeq",
            "type": "u64"
          },
          {
            "name": "leafIndex",
            "type": "u32"
          },
          {
            "name": "beforeSlot",
            "type": "u64"
          },
          {
            "name": "leaf",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "requestCommit",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "responseCommit",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "reasonsHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "postedSlot",
            "type": "u64"
          },
          {
            "name": "commits",
            "docs": [
              "attested: commits in commit order, their clerks, reveals (NONE = not revealed) and revealed reasons hashes"
            ],
            "type": {
              "array": [
                {
                  "array": [
                    "u8",
                    32
                  ]
                },
                3
              ]
            }
          },
          {
            "name": "committers",
            "type": {
              "array": [
                "pubkey",
                3
              ]
            }
          },
          {
            "name": "reveals",
            "type": {
              "array": [
                "u8",
                3
              ]
            }
          },
          {
            "name": "revealReasons",
            "type": {
              "array": [
                {
                  "array": [
                    "u8",
                    32
                  ]
                },
                3
              ]
            }
          },
          {
            "name": "nCommits",
            "type": "u8"
          },
          {
            "name": "needed",
            "docs": [
              "2 for the first round, 3 after a split drew a third clerk"
            ],
            "type": "u8"
          },
          {
            "name": "commitEndSlot",
            "docs": [
              "the attested window of this seat: commits until commit_end_slot, reveals until commit_end_slot + reveal_slots"
            ],
            "type": "u64"
          },
          {
            "name": "drawnSlot",
            "docs": [
              "when the designated clerk(s) of this phase were fixed (the phase runs designated_slots from here)"
            ],
            "type": "u64"
          },
          {
            "name": "phase",
            "docs": [
              "the phase number (0 at assign, +1 per redesignate); sealed k = phase mod 64, attested pair 64 + 2(phase mod 32), third 192 + phase"
            ],
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "seatPaid",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "seatRedesignated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "phase",
            "type": "u16"
          },
          {
            "name": "clerks",
            "docs": [
              "[0] sealed / first attested, [1] second attested, [2] the third after a split"
            ],
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "missed",
            "docs": [
              "the phase's taker that posted nothing (default when none) and what it paid"
            ],
            "type": "pubkey"
          },
          {
            "name": "toFund",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "seatReleased",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "releasedSlot",
            "docs": [
              "R4-04: step 1; every call under the seat commit started at or before this slot is evidence once the salt is revealed"
            ],
            "type": "u64"
          },
          {
            "name": "revealFromSlot",
            "docs": [
              "the clerk reveals its salt (reveal_release) in [reveal_from_slot, reveal_until_slot], else charge_release charges it"
            ],
            "type": "u64"
          },
          {
            "name": "revealUntilSlot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "seatTaken",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "phase",
            "type": "u32"
          },
          {
            "name": "saltHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "seatVoided",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "notary",
            "type": "pubkey"
          },
          {
            "name": "faultSeq",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "seatsAssigned",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "court",
            "type": "bool"
          },
          {
            "name": "clerks",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "seed",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "designatedUntilSlot",
            "type": "u64"
          },
          {
            "name": "cranker",
            "type": "pubkey"
          },
          {
            "name": "crankFee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "take",
      "docs": [
        "A clerk's one salt commitment for one seat (`[\"take\", case, u8 seat_code, clerk]`), made before it calls the model (FF-01)."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "case",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "clerk",
            "type": "pubkey"
          },
          {
            "name": "saltHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "slot",
            "type": "u64"
          },
          {
            "name": "released",
            "docs": [
              "R2-02/R3-01/R4-04: released by release_seat (step 1): this Take can no longer post; its salt is revealed by reveal_release",
              "(step 2, from released_slot + EVIDENCE_GAP), and then any readable sealed answer under it whose call started at or before the",
              "release is a provable dropped answer (prove_released)"
            ],
            "type": "bool"
          },
          {
            "name": "releasedSlot",
            "type": "u64"
          },
          {
            "name": "salt",
            "docs": [
              "the revealed salt (zero until reveal_release)"
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "proven",
            "type": "bool"
          },
          {
            "name": "revealed",
            "type": "bool"
          },
          {
            "name": "charged",
            "docs": [
              "R4-04/R5-02: the reveal never came: charged by charge_release (cheat_bps + the silent taker's price, barred)"
            ],
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "template",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "hash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "provider",
            "type": "u16"
          },
          {
            "name": "endpoint",
            "type": "u16"
          },
          {
            "name": "model",
            "type": "bytes"
          },
          {
            "name": "maxTokens",
            "type": "u32"
          },
          {
            "name": "prefixLen",
            "type": "u32"
          },
          {
            "name": "body",
            "docs": [
              "prefix || suffix (the canonical request bytes around the escaped prompt)"
            ],
            "type": "bytes"
          },
          {
            "name": "locator",
            "docs": [
              "the structural bytes right before the model's reply text in the canonical response (e.g. `\"content\":[{\"text\":\"`)"
            ],
            "type": "bytes"
          },
          {
            "name": "stopOk",
            "docs": [
              "the bytes that must appear exactly once in a complete answer (e.g. `\"stop_reason\":\"end_turn\"`)"
            ],
            "type": "bytes"
          },
          {
            "name": "close",
            "docs": [
              "the bytes that must follow the reply's closing quote (FF-12; e.g. `}` for Google: no thought part)"
            ],
            "type": "bytes"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "activeAfterSlot",
            "type": "u64"
          },
          {
            "name": "benches",
            "type": "u32"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "templateActivated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "template",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "templateProposed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "template",
            "type": "pubkey"
          },
          {
            "name": "hash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "providerId",
            "type": "u16"
          },
          {
            "name": "endpointId",
            "type": "u16"
          },
          {
            "name": "model",
            "type": "string"
          },
          {
            "name": "maxTokens",
            "type": "u32"
          },
          {
            "name": "activeAfterSlot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "templateRetired",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "template",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "treasuryWithdrawn",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "to",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    }
  ]
};
