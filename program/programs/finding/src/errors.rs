use anchor_lang::prelude::*;

#[error_code]
pub enum FindingError {
    #[msg("only the program's upgrade authority runs init_config")]
    NotUpgradeAuthority,
    #[msg("admin only")]
    NotAdmin,
    #[msg("parameters outside their hard caps")]
    BadParams,
    #[msg("paused")]
    Paused,
    #[msg("the program is closing")]
    Closing,
    #[msg("only while closing")]
    NotClosing,
    #[msg("arithmetic overflow")]
    Overflow,
    #[msg("not a token mint")]
    BadMint,
    #[msg("bad template (sizes, provider, endpoint or hash)")]
    BadTemplate,
    #[msg("the template is not in the state this needs")]
    TemplateState,
    #[msg("too early: the notice delay has not passed")]
    TooEarly,
    #[msg("bad bench (seats, weights, fees, grade, mode or min_seats)")]
    BadBench,
    #[msg("the bench is not in the state this needs")]
    BenchState,
    #[msg("bad provider id")]
    BadProvider,
    #[msg("bad roll page (address, provider or page)")]
    BadRoll,
    #[msg("the roll is full or a page is missing")]
    RollFull,
    #[msg("a roll page this needs was not passed")]
    MissingRoll,
    #[msg("bond below the parameter")]
    LowBond,
    #[msg("the clerk is not in the state this needs")]
    ClerkState,
    #[msg("wrong clerk")]
    WrongClerk,
    #[msg("the clerk does not serve this provider")]
    NoCapability,
    #[msg("bad record (layout, sizes, text rules or state)")]
    BadRecord,
    #[msg("the record text breaks the rules (UTF-8, control bytes, fences)")]
    BadText,
    #[msg("the prompt length does not match the record")]
    PromptLength,
    #[msg("bad window")]
    BadWindow,
    #[msg("bad standard")]
    BadStandard,
    #[msg("bad callback")]
    BadCallback,
    #[msg("the case is not in the state this needs")]
    CaseState,
    #[msg("bad seat")]
    BadSeat,
    #[msg("the seat is not open")]
    SeatState,
    #[msg("the answer window is over")]
    WindowOver,
    #[msg("the answer window is still open")]
    WindowOpen,
    #[msg("only the designated clerk answers in the designated window")]
    NotDesignated,
    #[msg("already assigned")]
    AlreadyAssigned,
    #[msg("not assigned yet")]
    NotAssigned,
    #[msg("not the SlotHashes sysvar, or the draw slot is not in it yet")]
    BadSlotHashes,
    #[msg("bad answer buffer")]
    BadBuffer,
    #[msg("the CPI target is not the configured Apostille program")]
    WrongApostille,
    #[msg("no return data from the Apostille program")]
    NoReturn,
    #[msg("the sealed receipt does not meet the bench (grade, notary, witnesses, error flag)")]
    Policy,
    #[msg("the receipt is for another provider, endpoint or model than the template")]
    WrongModel,
    #[msg("the request commit is not this seat's request")]
    WrongRequest,
    #[msg("the response bytes do not match the receipt")]
    WrongResponse,
    #[msg("the response is longer than allowed")]
    ResponseTooLong,
    #[msg("not a complete status-200 answer")]
    NotOk,
    #[msg("the answer did not stop normally")]
    NotStopped,
    #[msg("the reply does not open with the finding exactly once")]
    NoAnswer,
    #[msg("the reply's letter is not one of the case's options")]
    BadLetter,
    #[msg("this bench does not take attested seats now")]
    NotAttested,
    #[msg("already committed, or the seat has all its commits")]
    Committed,
    #[msg("reveals are not open, or closed")]
    RevealWindow,
    #[msg("the reveal does not open the commit")]
    BadReveal,
    #[msg("nothing to settle yet")]
    NothingToSettle,
    #[msg("an attested seat must be settled first")]
    SettleFirst,
    #[msg("the review window is closed, or a review exists")]
    ReviewWindow,
    #[msg("this case has no review bench")]
    NoReviewBench,
    #[msg("the review is not in the state this needs")]
    ReviewState,
    #[msg("not final yet")]
    NotFinal,
    #[msg("the earlier receipt does not prove a cherry-pick")]
    NotACherryPick,
    #[msg("wrong account")]
    WrongAccount,
    #[msg("the callback already ran or is not set")]
    CallbackState,
    #[msg("open accounts remain")]
    AccountsOpen,
    #[msg("the sealed call started too close to the take, or the post came too soon after the call")]
    Timing,
    #[msg("wrong recipient")]
    WrongRecipient,
    #[msg("the release is not in the state this needs (not released, already revealed or already charged)")]
    ReleaseState,
}
