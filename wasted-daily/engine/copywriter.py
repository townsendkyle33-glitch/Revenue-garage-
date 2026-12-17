"""Hooks, titles, captions and hashtags, written per platform."""
import hashlib

HOOKS = {
    "streamer": ["He was not ready for GTA 6 😭"],
    "hype": ["GTA 6 is almost here", "The wait is basically over", "Leonida in a few hours"],
    "funny": ["He did NOT see that coming 💀", "This is why I don't trust NPCs", "Wait for it…",
              "The physics in this game 😭", "Worst getaway ever", "Bro had ONE job"],
    "rp": ["Cop pulls over the wrong guy", "This RP scene went off the rails", "The judge had enough",
           "Funniest traffic stop in RP", "He talked his way out of THIS?"],
    "cars": ["Cleanest build in Los Santos", "This car is not street legal", "Watch the drift 👀",
             "0 to wasted in 3 seconds", "Rate this build 1-10"],
    "chase": ["5 stars and no plan", "The cops were NOT ready", "Craziest escape you'll see today",
              "This chase ends in the worst way"],
}

TAGS = {
    "streamer": ["gta6", "gta6clips", "twitchclips", "kickclips", "streamerclips"],
    "hype": ["gta6", "gta", "gtavi", "gaming", "gtaclips"],
    "funny": ["gta", "gtafunny", "gtaclips", "gaming", "funnymoments"],
    "rp": ["gtarp", "gta", "roleplay", "gtaclips", "fivem"],
    "cars": ["gtacars", "gta", "carmeet", "gtaclips", "gaming"],
    "chase": ["gta", "policechase", "gtaclips", "gaming", "gtaonline"],
}


def _pick(options, seed):
    return options[int(hashlib.md5(seed.encode()).hexdigest(), 16) % len(options)]


def hook_for(category, transcript, seed):
    return _pick(HOOKS.get(category, HOOKS["funny"]), seed + transcript[:20])


# Comment prompts (growth plan, Dec 17): a question gets replies, replies push reach.
CTAS = ["Which streamer should we clip next? 👇", "Rate this 1–10 👇", "Would you have done better? 👇",
        "Funniest GTA 6 streamer right now? 👇", "Did he deserve that? 👇", "Tag someone who drives like this 👇"]


def write(clip, credit_handle=None):
    cat, hook = clip["category"], clip["hook"]
    credit = f"\n\n🎥 {credit_handle}" if credit_handle else ""
    cta = _pick(CTAS, hook)
    tags = TAGS.get(cat, TAGS["funny"])
    return {
        # X: no hashtags, short, credit last
        "x": {"text": f"{hook}\n\n{cta}{credit}"},
        # Instagram: hook, value line, credit, 3-5 hashtags
        "instagram": {"text": f"{hook}\n\n{cta}\nFollow for daily GTA 6 streamer clips.{credit}\n\n" + " ".join("#" + t for t in tags[:5])},
        # TikTok: short caption + a few tags; title field used too
        "tiktok": {"text": f"{hook} {cta}{credit} " + " ".join("#" + t for t in tags[:4]), "title": hook[:90]},
        # YouTube Shorts: title <= 100 chars incl. #shorts
        "youtube": {"title": f"{hook} #shorts"[:100],
                    "text": f"{hook}\n\n{cta}{credit}\n\nDaily GTA 6 streamer moments.\n#gta6 #shorts"},
        "facebook": {"text": f"{hook}{credit}"},
    }
