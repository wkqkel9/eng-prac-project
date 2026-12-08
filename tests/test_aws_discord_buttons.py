import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import discord

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))
from aws_daily_review import ReviewQueue, parse_feed
from aws_review_discord import DiscordReviewClient, card_summary, review_message
from test_aws_daily_review import feed


class DiscordReviewButtonTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.queue = ReviewQueue(Path(directory.name) / "review.sqlite3")
        self.articles = parse_feed(feed(7))
        self.day = "2026-12-07"
        self.queue.create(self.day, "12", self.articles, discord_channel="123")
        self.client = DiscordReviewClient(self.queue, 123)
        self.client._connection.user = SimpleNamespace(id=99)
        self.addAsyncCleanup(self.client.close)
        self.message = SimpleNamespace(id=789, edit=AsyncMock())
        self.channel = SimpleNamespace(send=AsyncMock(return_value=self.message),
                                       get_partial_message=lambda message_id: self.message)
        self.enterContext(patch.object(self.client, "is_ready", return_value=True))
        self.enterContext(patch.object(self.client, "get_partial_messageable", return_value=self.channel))

    def interaction(self, action, member_id=100, *, revision=0, values=None, channel_id=123, author_id=99):
        component = discord.ComponentType.string_select if action == "partial" else discord.ComponentType.button
        return SimpleNamespace(
            type=discord.InteractionType.component,
            data={"component_type": component.value, "custom_id": f"aws-candidates:12:{revision}:{action}",
                  "values": values},
            guild_id=1,
            channel_id=channel_id,
            user=SimpleNamespace(id=member_id, guild_permissions=discord.Permissions.none()),
            response=SimpleNamespace(defer=AsyncMock(), send_message=AsyncMock(), send_modal=AsyncMock()),
            followup=SimpleNamespace(send=AsyncMock()),
            message=SimpleNamespace(author=SimpleNamespace(id=author_id)),
        )

    async def test_regular_members_can_refresh_and_publish_only_the_latest_list(self):
        self.assertEqual(await self.client.deliver(), 1)
        original = self.channel.send.call_args.kwargs
        self.assertIn("응답하지 않으면 프로젝트에 반영되지 않아요.", original["content"])
        self.assertEqual(len(original["embeds"]), 7)
        self.assertEqual(original["embeds"][0].description, "About AWS & cloud 0.")
        select, replace_all, publish_all = original["view"].children
        self.assertEqual(len(select.options), 7)
        self.assertEqual(select.max_values, 6)
        self.assertEqual(select.options[0].description, "About AWS & cloud 0.")
        self.assertEqual(replace_all.label, "전체 재요청")
        self.assertEqual(publish_all.label, "반영할 글 선택")
        self.assertIsNone(self.queue.published(self.day))

        def available(*, exclude, count):
            return parse_feed(feed(15), exclude=exclude, count=count)

        partial = self.interaction("partial", 100, values=["6"])
        full = self.interaction("all", 101, revision=1)
        with patch("aws_review_discord.collect_articles", side_effect=available):
            await self.client.on_interaction(partial)
            updated = self.queue.current(self.day)["articles"]
            self.assertEqual(updated[:6], self.articles[:6])
            self.assertEqual(updated[6]["title"], "AWS 7")
            self.assertIsNone(self.queue.published(self.day))
            partial.followup.send.assert_awaited_once_with("글 1개를 교체했어요. 새 목록을 확인해 주세요.", ephemeral=True)
            await self.client.on_interaction(full)
            full.followup.send.assert_awaited_once_with("글 7개를 교체했어요. 새 목록을 확인해 주세요.", ephemeral=True)
        self.assertIsNone(self.queue.published(self.day))
        self.assertEqual(self.channel.send.await_count, 1)
        self.assertEqual(self.message.edit.await_count, 2)

        stale = self.interaction("publish", 103, revision=1)
        await self.client.on_interaction(stale)
        self.assertIn("목록이 바뀌었어요", stale.response.send_message.call_args.args[0])
        approve = self.interaction("publish", 104, revision=2)
        await self.client.on_interaction(approve)
        modal = approve.response.send_modal.call_args.args[0]
        select = modal.to_components()[0]["component"]
        self.assertEqual(select["type"], discord.ComponentType.checkbox_group.value)
        self.assertEqual(select["min_values"], 1)
        self.assertEqual(select["max_values"], 7)
        self.assertTrue(all(option["default"] for option in select["options"]))
        self.assertIsNone(self.queue.published(self.day))
        submit = self.interaction("publish", 104)
        await modal._scheduled_task(submit, [{"type": 18, "component": {
            "type": select["type"], "custom_id": select["custom_id"], "values": ["6", "0", "2"],
        }}], {})
        submit.followup.send.assert_awaited_once_with("글 3개를 프로젝트에 반영했어요.", ephemeral=True)
        candidates = self.queue.current(self.day)["articles"]
        self.assertEqual(self.queue.published(self.day), [candidates[index] for index in [0, 2, 6]])
        self.assertEqual(len(self.message.edit.call_args.kwargs["embeds"]), 3)
        self.assertIsNone(self.message.edit.call_args.kwargs["view"])

    async def test_confirmation_after_replacement_leaves_new_list_unpublished(self):
        approve = self.interaction("publish")
        await self.client.on_interaction(approve)
        modal = approve.response.send_modal.call_args.args[0]
        field = modal.to_components()[0]["component"]
        extra = parse_feed(feed(8), exclude={article["url"] for article in self.articles}, count=1)
        self.queue.replace_discord("12", 0, "123", [0], extra)

        submit = self.interaction("publish")
        await modal._scheduled_task(submit, [{"type": 18, "component": {
            "type": field["type"], "custom_id": field["custom_id"], "values": ["0"],
        }}], {})

        self.assertIn("목록이 바뀌었어요", submit.followup.send.call_args.args[0])
        self.assertIsNone(self.queue.published(self.day))

    async def test_saved_five_article_list_can_still_be_refreshed_and_published(self):
        legacy_day = "2026-12-06"
        with patch("aws_daily_review.ARTICLE_COUNT", 5):
            legacy = parse_feed(feed(5))
            self.queue.create(legacy_day, "11", legacy, discord_channel="123")
        await self.client.deliver()
        payload = self.channel.send.call_args.kwargs
        select, _, publish = payload["view"].children
        self.assertEqual(select.max_values, 4)
        self.assertEqual(publish.label, "반영할 글 선택")

        def available(*, exclude, count):
            return parse_feed(feed(10), exclude=exclude, count=count)

        with patch("aws_review_discord.collect_articles", side_effect=available):
            self.assertEqual(self.client.refresh("11", 0), 5)
        self.assertIsNone(self.queue.published(legacy_day))
        self.assertEqual(self.queue.publish_discord("11", 1, "123"), 5)
        self.assertEqual(self.queue.published(legacy_day), parse_feed(feed(10), exclude={a["url"] for a in legacy}, count=5))

    async def test_rejects_another_channel_or_another_message_author(self):
        for interaction in (self.interaction("publish", channel_id=555),
                            self.interaction("publish", author_id=555)):
            await self.client.on_interaction(interaction)
            interaction.response.send_message.assert_awaited_once()
            interaction.response.defer.assert_not_awaited()
        self.assertIsNone(self.queue.published(self.day))

    async def test_delivery_retries_unsent_list_and_does_not_post_twice(self):
        self.channel.send.side_effect = [ConnectionError(), self.message]
        with self.assertRaises(ConnectionError):
            await self.client.deliver()
        self.assertEqual(await self.client.deliver(), 1)
        self.assertEqual(await self.client.deliver(), 0)
        self.assertEqual(self.channel.send.await_count, 2)

    async def test_insufficient_replacements_leave_list_pending_and_intact(self):
        refresh = self.interaction("all")
        def available(*, exclude, count):
            return parse_feed(feed(9), exclude=exclude, count=count)

        with patch("aws_review_discord.collect_articles", side_effect=available):
            await self.client.on_interaction(refresh)
        self.assertIn("2개 남았어요", refresh.followup.send.call_args.args[0])
        self.assertIn("목록은 그대로", refresh.followup.send.call_args.args[0])
        self.assertEqual(self.queue.current(self.day)["articles"], self.articles)
        self.assertIsNone(self.queue.published(self.day))

    async def test_completed_resend_after_deleted_message_omits_none_view(self):
        self.assertEqual(await self.client.deliver(), 1)
        self.queue.publish_discord("12", 0, "123")
        self.message.edit.side_effect = discord.NotFound(SimpleNamespace(status=404, reason="Not Found"), "Unknown Message")
        self.assertEqual(await self.client.deliver(), 1)
        self.assertNotIn("view", self.channel.send.call_args.kwargs)

    async def test_review_cards_show_rss_title_link_and_readable_english_summary(self):
        raw_feed = feed(7).replace(
            b"<p>About AWS &amp; cloud 0.</p>",
            b'<p>Amazon <strong>EC2</strong>, S3 &amp; AWS Lambda get up<em>dates</em>.</p>'
            b'<script>hiddenScript()</script><style>p { color: red; }</style>'
            b'<p>Learn more in the <a href="https://aws.amazon.com/blogs/aws/">AWS News Blog</a>.</p>',
        )
        delivery = {**self.queue.discord_deliveries("123")[0], "articles": parse_feed(raw_feed)}
        payload = review_message(delivery)

        self.assertEqual(len(payload["embeds"]), 7)
        for index, embed in enumerate(payload["embeds"]):
            self.assertEqual(embed.title, f"{index + 1}. AWS {index}")
            self.assertEqual(embed.url, f"https://aws.amazon.com/blogs/aws/article-{index}/")

        expected = "Amazon EC2, S3 & AWS Lambda get updates. Learn more in the AWS News Blog."
        self.assertEqual(payload["embeds"][0].description, expected)
        self.assertEqual(payload["view"].children[0].options[0].description, expected)

    async def test_review_cards_show_trimmed_summary_and_handle_missing_or_markdown_text(self):
        long_text = "Amazon EC2 now supports " + " ".join(f"feature{i}" for i in range(40))
        delivery = {
            "day": self.day,
            "execution": "12",
            "revision": 0,
            "completed_at": None,
            "articles": [
                {"title": "With summary", "url": "https://aws.amazon.com/blogs/aws/a/", "summary": "  Launch *new* _GPU_ instances.  "},
                {"title": "With excerpt only", "url": "https://aws.amazon.com/blogs/aws/b/", "excerpt": long_text},
                {"title": "No summary", "url": "https://aws.amazon.com/blogs/aws/c/"},
                {"title": "Blank summary", "url": "https://aws.amazon.com/blogs/aws/d/", "summary": "   "},
                {"title": "Short summary", "url": "https://aws.amazon.com/blogs/aws/e/", "summary": "Simple update."},
            ],
        }
        payload = review_message(delivery)
        self.assertEqual(payload["embeds"][0].description, r"Launch \*new\* \_GPU\_ instances.")
        self.assertTrue(payload["embeds"][1].description.endswith("…"))
        self.assertLessEqual(len(card_summary(delivery["articles"][1])), 160)
        self.assertIsNone(payload["embeds"][2].description)
        self.assertIsNone(payload["embeds"][3].description)
        select = payload["view"].children[0]
        self.assertLessEqual(len(select.options[1].description), 95)
        self.assertIsNone(select.options[2].description)
