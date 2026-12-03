// The specimen: what the home figure and the card draw before the first real case exists. Every surface that shows it says
// SPECIMEN and "sample values, not a real case"; it carries no receipt ids, no clerk keys and no counts.
export const SPECIMEN = Object.freeze({
  case: 'specimen',
  specimen: true,
  question: 'Does the submission in the record meet the acceptance criteria of the bounty?',
  options: ['Meets the criteria', 'Does not meet them', 'Undeterminable from the record'],
  standard: 'balance',
  bench: { name: 'Bench of Three', mode: 'sealed' },
  status: 'provisional',
  seats: [
    { index: 0, provider: 'anthropic', model: 'a model from Anthropic', status: 'sealed', option: 'A', grade: 'A', receipt: { response_commit: 'specimen-seat-1' } },
    { index: 1, provider: 'openai', model: 'a model from OpenAI', status: 'sealed', option: 'A', grade: 'A', receipt: { response_commit: 'specimen-seat-2' } },
    { index: 2, provider: 'google', model: 'a model from Google', status: 'sealed', option: 'A', grade: 'A', receipt: { response_commit: 'specimen-seat-3' } },
  ],
  finding: { option: 'A', status: 'provisional', lowest_grade: 'A' },
});
