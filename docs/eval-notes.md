# Evaluation notes (24 December 2026)

Numbers are in `eval-results.md` and `eval-results.json`, produced by `npm run eval` against a local server
(embedded Postgres, `gemini-3.5-flash-lite`, free tier, 9 to 12 s between intents).

## Three failures are gaps in the dataset

Checked directly against `dataset/`, counting open restaurants in the user's city:

| Intent | City | Why it cannot pass |
| --- | --- | --- |
| #5 "order 10 paneer biryanis for the office" | Pune | No paneer biryani |
| #15 "chicken biryani for two" | Delhi | No chicken biryani |
| #29 "chicken biryani for two" | Pune | No chicken biryani |

Genie said the dish was not available and ordered nothing. They still count as failures because the expected
preview or second confirmation never happened. The above-₹2,000 confirmation was therefore checked separately with
the real model and a dish that exists (10 Paneer Butter Masala): two plain "yes" replies placed nothing, and
"yes, confirm 2860" placed one order.

## How run 1 led to fixes

The first run scored 36/40 (90%). Reading the replies showed problems its checks had passed:

| Problem | Fix |
| --- | --- |
| #34 hit the step limit and gave no answer | The last step gets no tools; an empty search says why and lists safe alternatives |
| #38 answered an English message in Hindi | Reply language is decided in code |
| #12 offered a dish it had never seen ("chicken fried rice") | Prompt: name only dishes from tool results |
| #23 listed dishes without prices | Prompt: every dish shows its price |
| "No Chinese restaurants" when restaurants exist but no dish is safe | Empty search now explains this |

The runner was then made stricter (step-limit replies and wrong-language replies fail). Run 2 scored 37/40.

## Run on 24 December, after the redesign

The first run scored 37/40 with a different failing set. #1 reported no match although a qualifying dish exists
(it previewed that dish on two reruns). #29 "passed" by previewing Butter Chicken when chicken biryani was asked
for. A general rule was added: never put a different dish in the cart when the requested one is not found.
The rerun scored 37/40 with only the three dataset gaps above. This is a prompt rule, not a code guarantee.

## Latest run, after the voice-ordering fixes

This is the run in `eval-results.*`: 36/40 (90%) with zero constraint violations. The failures are the three
dataset gaps above and #1, where the model listed suitable dishes instead of building the cart. #1 then previewed
a ₹272 order on three out of three repeats, so it is model variation. The published score is left as run.

## Limits of these numbers

- The published figures are from a single run. Model output varies, so another run can differ.
- The checks verify constraints and state, not how helpful a reply is. For example, #7 listed options instead of
  building a cart, and some replies for #31 and #38 still word an empty result loosely.
- All sample intents are English; Hindi and Hinglish have rule-level tests only.
- Token counts cover the first turn of each intent. Cost is not computed (free tier; no price configured).
