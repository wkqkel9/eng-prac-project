"""Deliver AWS candidate lists and handle explicit decisions in the review channel."""

import asyncio
import logging
import re
from functools import partial
from sqlite3 import Error as DatabaseError

import discord

from aws_daily_review import InsufficientFeedArticles, collect_articles


LOGGER = logging.getLogger(__name__)
COMPONENT = re.compile(r"aws-candidates:([0-9]{1,20}):([0-9]{1,12}):(partial|all|publish)")
SUMMARY_LIMIT = 160
OPTION_SUMMARY_LIMIT = 95


def card_summary(article, *, limit=SUMMARY_LIMIT):
    raw = article.get("summary") or article.get("excerpt") or ""
    summary = " ".join(str(raw).split())
    if not summary:
        return None
    if len(summary) > limit:
        clipped = summary[:limit - 1]
        if " " in clipped:
            clipped = clipped.rsplit(" ", 1)[0]
        summary = clipped.rstrip(" ,;:-") + "…"
    return summary


def review_message(delivery):
    articles = delivery["articles"]
    if delivery["completed_at"] and delivery.get("selected") is not None:
        articles = [articles[index] for index in delivery["selected"]]
    content = f"**{delivery['day']} · AWS 글 {len(articles)}개**"
    color = discord.Color.green() if delivery["completed_at"] else discord.Color.from_rgb(255, 153, 0)
    embeds = []
    for index, article in enumerate(articles):
        summary = card_summary(article)
        description = discord.utils.escape_markdown(summary) if summary else None
        embeds.append(discord.Embed(
            title=f"{index + 1}. {article['title']}"[:256],
            url=article["url"],
            description=description,
            color=color,
        ))
    if delivery["completed_at"]:
        return {"content": f"{content}\n프로젝트에 반영했어요.", "embeds": embeds, "view": None}

    prefix = f"aws-candidates:{delivery['execution']}:{delivery['revision']}:"
    publish_label = "반영할 글 선택"
    # The Gateway listener handles components after the in-memory view expires or the bot restarts.
    view = discord.ui.View(timeout=60)
    view.add_item(discord.ui.Select(
        custom_id=prefix + "partial", placeholder="바꿀 글 선택", min_values=1, max_values=len(articles) - 1,
        options=[discord.SelectOption(
            label=f"{index + 1}. {article['title']}"[:100],
            description=card_summary(article, limit=OPTION_SUMMARY_LIMIT),
            value=str(index),
        ) for index, article in enumerate(articles)], row=0,
    ))
    view.add_item(discord.ui.Button(label="전체 재요청", style=discord.ButtonStyle.secondary,
                                    custom_id=prefix + "all", row=1))
    view.add_item(discord.ui.Button(label=publish_label, style=discord.ButtonStyle.success,
                                    custom_id=prefix + "publish", row=1))
    return {
        "content": (f"{content}\n바꿀 글을 고르거나 **전체 재요청** 또는 **{publish_label}**을 눌러 주세요. "
                    "응답하지 않으면 프로젝트에 반영되지 않아요."),
        "embeds": embeds,
        "view": view,
    }


class PublishSelection(discord.ui.Modal):
    def __init__(self, articles, submit_selection):
        super().__init__(title="AWS 글 반영", timeout=300)
        self.submit_selection = submit_selection
        self.indexes = {str(index): index for index in range(len(articles))}
        self.selection = discord.ui.CheckboxGroup(
            min_values=1, max_values=len(articles),
            options=[discord.CheckboxGroupOption(
                label=f"{index + 1}. {article['title']}"[:100], value=str(index), default=True,
            ) for index, article in enumerate(articles)],
        )
        self.add_item(discord.ui.Label(
            text="반영할 글", description="뺄 글을 해제한 뒤 제출해 주세요.", component=self.selection,
        ))

    async def on_submit(self, interaction):
        indexes = [self.indexes.get(value, -1) for value in self.selection.values]
        await self.submit_selection(interaction, indexes)


class DiscordReviewClient(discord.Client):
    def __init__(self, queue, channel_id):
        super().__init__(intents=discord.Intents(guilds=True), allowed_mentions=discord.AllowedMentions.none())
        self.queue = queue
        self.channel_id = channel_id
        self.delivery_lock = asyncio.Lock()

    async def deliver(self):
        async with self.delivery_lock:
            deliveries = await asyncio.to_thread(self.queue.discord_deliveries, str(self.channel_id))
            if not deliveries:
                return 0
            if not self.is_ready():
                raise ConnectionError("Discord bot is not connected")
            channel = self.get_partial_messageable(self.channel_id)
            for delivery in deliveries:
                payload = review_message(delivery)
                message_id = delivery["message_id"]
                if message_id:
                    try:
                        await channel.get_partial_message(int(message_id)).edit(**payload)
                    except discord.NotFound:
                        message_id = None
                if not message_id:
                    send_payload = {key: value for key, value in payload.items() if key != "view" or value is not None}
                    message = await channel.send(**send_payload, nonce=f"aws:{delivery['execution']}")
                    message_id = str(message.id)
                await asyncio.to_thread(self.queue.mark_discord_delivered, delivery["execution"],
                                         delivery["revision"], message_id)
        return len(deliveries)

    def refresh(self, execution, revision, values=None):
        channel = str(self.channel_id)
        seen, article_count = self.queue.discord_refresh_context(execution, revision, channel)
        if values is None:
            indexes = list(range(article_count))
        else:
            allowed_values = {str(index) for index in range(article_count)}
            if not 1 <= len(values) < article_count or any(value not in allowed_values for value in values):
                raise ValueError("교체할 글을 다시 선택해 주세요.")
            indexes = [int(value) for value in values]
        try:
            articles = collect_articles(exclude=seen, count=len(indexes))
        except InsufficientFeedArticles as error:
            if error.available:
                message = (f"아직 보여주지 않은 AWS 글이 {error.available}개 남았어요. 목록은 그대로예요. "
                           f"바꿀 글을 {error.available}개 이하로 골라 주세요.")
            else:
                message = "아직 보여주지 않은 AWS 글이 없어요. 목록은 그대로예요."
            raise ValueError(message) from error
        except ValueError as error:
            raise ValueError("AWS 글을 읽어오지 못했어요. 잠시 뒤 다시 눌러 주세요.") from error
        self.queue.replace_discord(execution, revision, channel, indexes, articles)
        return len(indexes)

    async def on_interaction(self, interaction):
        if interaction.type != discord.InteractionType.component:
            return
        data = interaction.data or {}
        match = COMPONENT.fullmatch(data.get("custom_id", ""))
        if match is None:
            return
        execution, revision, action = match.groups()
        revision = int(revision)
        component = discord.ComponentType.string_select if action == "partial" else discord.ComponentType.button
        if data.get("component_type") != component.value:
            return
        message = interaction.message
        if (interaction.guild_id is None or interaction.channel_id != self.channel_id
                or self.user is None or message is None or message.author.id != self.user.id):
            await interaction.response.send_message("지정된 검토 채널에서만 사용할 수 있어요.", ephemeral=True)
            return

        # Discord has already verified channel access. Any member who can see this message can act.
        if action == "publish":
            await self.open_publish_selection(interaction, execution, revision)
        else:
            values = (data.get("values") or []) if action == "partial" else None
            await self.update_review(interaction, self.refresh, (execution, revision, values),
                                     "글 {count}개를 교체했어요. 새 목록을 확인해 주세요.")

    async def open_publish_selection(self, interaction, execution, revision):
        try:
            articles = await asyncio.to_thread(self.queue.discord_pending_articles, execution, revision,
                                               str(self.channel_id))
        except ValueError as error:
            await interaction.response.send_message(str(error), ephemeral=True)
            return
        except DatabaseError:
            LOGGER.warning("Could not open the AWS candidate list")
            await interaction.response.send_message("목록을 열지 못했어요. 잠시 뒤 다시 눌러 주세요.", ephemeral=True)
            return
        modal = PublishSelection(articles, partial(self.publish, execution, revision))
        await interaction.response.send_modal(modal)

    async def publish(self, execution, revision, interaction, indexes):
        await self.update_review(interaction, self.queue.publish_discord,
                                 (execution, revision, str(self.channel_id), indexes),
                                 "글 {count}개를 프로젝트에 반영했어요.")

    async def update_review(self, interaction, operation, args, success):
        await interaction.response.defer(ephemeral=True, thinking=True)
        try:
            count = await asyncio.to_thread(operation, *args)
        except ValueError as error:
            await interaction.followup.send(str(error), ephemeral=True)
            return
        except (OSError, DatabaseError):
            LOGGER.warning("Could not update the AWS candidate list")
            await interaction.followup.send("요청을 처리하지 못했어요. 잠시 뒤 다시 눌러 주세요.", ephemeral=True)
            return

        await interaction.followup.send(success.format(count=count), ephemeral=True)
        try:
            await self.deliver()
        except (OSError, discord.HTTPException, DatabaseError):
            LOGGER.warning("Could not refresh the Discord message; n8n will retry")
