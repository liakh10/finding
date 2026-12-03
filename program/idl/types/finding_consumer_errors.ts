
export const FindingConsumerErrorCode = {
  WrongFinding: 6000,
  NotFinal: 6001,
  NotCallback: 6002,
  BadOption: 6003
};

export type FindingConsumerErrorName = keyof typeof FindingConsumerErrorCode;
