/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/finding_consumer.json`.
 */
export type FindingConsumer = {
  "address": "2YHxtAjpXya7B6qrie3Sq8JcMJYESKihLPzZRssHeUaU",
  "metadata": {
    "name": "findingConsumer",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "An example Finding of Fact consumer: a bounty that states a case by CPI and pays only on a final finding"
  },
  "instructions": [
    {
      "name": "ask",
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
          "name": "creator",
          "writable": true,
          "signer": true,
          "relations": [
            "bounty"
          ]
        },
        {
          "name": "bounty",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  117,
                  110,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "creator"
              },
              {
                "kind": "account",
                "path": "bounty.id",
                "account": "bounty"
              }
            ]
          }
        },
        {
          "name": "config",
          "writable": true
        },
        {
          "name": "bench",
          "writable": true
        },
        {
          "name": "record",
          "writable": true
        },
        {
          "name": "case",
          "writable": true
        },
        {
          "name": "finding",
          "writable": true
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
          "name": "slotHashes"
        },
        {
          "name": "findingProgram",
          "address": "spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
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
          "name": "withCallback",
          "type": "bool"
        }
      ]
    },
    {
      "name": "onFinding",
      "docs": [
        "The finding program's push after a tally (signed by its callback authority PDA)."
      ],
      "discriminator": [
        105,
        183,
        3,
        40,
        14,
        193,
        162,
        26
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true
        },
        {
          "name": "finding"
        },
        {
          "name": "case"
        },
        {
          "name": "bounty"
        }
      ],
      "args": [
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
        }
      ]
    },
    {
      "name": "openBounty",
      "discriminator": [
        70,
        22,
        252,
        7,
        127,
        88,
        222,
        198
      ],
      "accounts": [
        {
          "name": "creator",
          "writable": true,
          "signer": true
        },
        {
          "name": "bounty",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  117,
                  110,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "creator"
              },
              {
                "kind": "arg",
                "path": "id"
              }
            ]
          }
        },
        {
          "name": "config",
          "writable": true
        },
        {
          "name": "record",
          "writable": true
        },
        {
          "name": "findingProgram",
          "address": "spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "id",
          "type": "u64"
        },
        {
          "name": "hunter",
          "type": "pubkey"
        },
        {
          "name": "payOption",
          "type": "u8"
        },
        {
          "name": "lamports",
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
      "name": "prepare",
      "docs": [
        "prepare_record for the bounty's Record (the asker = this bounty's PDA signs), as many times as it takes."
      ],
      "discriminator": [
        121,
        155,
        156,
        90,
        164,
        252,
        220,
        109
      ],
      "accounts": [
        {
          "name": "creator",
          "signer": true,
          "relations": [
            "bounty"
          ]
        },
        {
          "name": "bounty",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  117,
                  110,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "creator"
              },
              {
                "kind": "account",
                "path": "bounty.id",
                "account": "bounty"
              }
            ]
          }
        },
        {
          "name": "record",
          "writable": true
        },
        {
          "name": "findingProgram",
          "address": "spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p"
        }
      ],
      "args": [
        {
          "name": "maxBytes",
          "type": "u32"
        }
      ]
    },
    {
      "name": "settle",
      "docs": [
        "Pays the hunter on a final finding of the paying option; any other final outcome returns the escrow to the creator."
      ],
      "discriminator": [
        175,
        42,
        185,
        87,
        144,
        131,
        102,
        212
      ],
      "accounts": [
        {
          "name": "bounty",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  117,
                  110,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "bounty.creator",
                "account": "bounty"
              },
              {
                "kind": "account",
                "path": "bounty.id",
                "account": "bounty"
              }
            ]
          }
        },
        {
          "name": "creator",
          "writable": true,
          "relations": [
            "bounty"
          ]
        },
        {
          "name": "hunter",
          "writable": true,
          "relations": [
            "bounty"
          ]
        },
        {
          "name": "finding"
        },
        {
          "name": "config",
          "writable": true
        },
        {
          "name": "instructions"
        },
        {
          "name": "findingProgram",
          "address": "spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p"
        }
      ],
      "args": []
    },
    {
      "name": "write",
      "discriminator": [
        235,
        116,
        91,
        200,
        206,
        170,
        144,
        120
      ],
      "accounts": [
        {
          "name": "creator",
          "signer": true,
          "relations": [
            "bounty"
          ]
        },
        {
          "name": "bounty",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  117,
                  110,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "creator"
              },
              {
                "kind": "account",
                "path": "bounty.id",
                "account": "bounty"
              }
            ]
          }
        },
        {
          "name": "record",
          "writable": true
        },
        {
          "name": "findingProgram",
          "address": "spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p"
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
      "name": "bounty",
      "discriminator": [
        237,
        16,
        105,
        198,
        19,
        69,
        242,
        234
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "wrongFinding",
      "msg": "not this bounty's finding"
    },
    {
      "code": 6001,
      "name": "notFinal",
      "msg": "the finding is not final yet"
    },
    {
      "code": 6002,
      "name": "notCallback",
      "msg": "not the finding program's callback authority"
    },
    {
      "code": 6003,
      "name": "badOption",
      "msg": "bad option"
    }
  ],
  "types": [
    {
      "name": "bounty",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "hunter",
            "type": "pubkey"
          },
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "payOption",
            "type": "u8"
          },
          {
            "name": "lamports",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    }
  ]
};
