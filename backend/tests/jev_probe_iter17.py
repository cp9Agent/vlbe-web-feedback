# Direct Jev probe: choice/score/noul shapes for the app's question types (iter17)
import asyncio
import sys

sys.path.insert(0, "/app/backend")
from jev import jev_ask  # noqa: E402
from typesafe_sdk import Choice, Noul, Score  # noqa: E402

CRIT = ["spam or rude", "low effort", "okay", "good, relevant", "great, thoughtful or funny"]


async def main():
    for cm in ["k", "nice", "This framing is amazing, the colours look like an old film photo. What camera did you use?",
               "Haha the cat photobombing in the back is legendary, made my whole day 😂 the timing is perfect"]:
        r = await jev_ask({"post_caption": "sunset at the pier", "comment": cm}, {"quality": Score(instructions="How valuable is this comment to other readers of the post?", criteria=CRIT)})
        s = r.scores["quality"]
        print("SCORE", round(s.score, 2), {k: v for k, v in vars(s).items() if k != "score"} if hasattr(s, "__dict__") else s, "|", cm[:30])
    r = await jev_ask({"live_stream_title": "Baking cake"}, {"category": Choice(instructions="Which category?", criteria={"Cooking": "food", "Gaming": "games"})})
    print("CHOICE", r.choices["category"])
    r = await jev_ask({"message": "hi there"}, {"spam": Noul(instructions="Is this spam?")})
    print("NOUL", r.nouls["spam"])

asyncio.run(main())
