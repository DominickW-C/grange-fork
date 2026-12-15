defmodule GrangeWeb.FarmChannelSocial do
  @moduledoc "Channel helpers for farm chat, emotes, and sleep voting."

  import GrangeWeb.FarmChannelAuth, only: [with_user: 2]
  import Phoenix.Channel, only: [broadcast: 3, broadcast!: 3]
  import Phoenix.Socket, only: [assign: 3]

  alias Grange.{Chat, DayNight, SleepVotes, WorldClock}

  @min_emote_interval_ms 500
  @emotes ~w(wave cheer dance sit sleep shrug)

  def handle_chat(text, socket) do
    user = socket.assigns[:user]
    owner = socket.assigns[:owner]
    now = System.monotonic_time(:millisecond)

    with %{username: username} <- user,
         true <- is_binary(owner),
         {:ok, line} <- Chat.normalize(text),
         {:ok, sent_at} <- Chat.throttle(socket.assigns[:chat_sent_at] || [], now) do
      broadcast!(socket, "chat", Chat.line_payload(username, line))
      {:reply, :ok, assign(socket, :chat_sent_at, sent_at)}
    else
      {:error, :slow_down} -> {:reply, {:error, %{error: "slow down"}}, socket}
      {:error, reason} when is_binary(reason) -> {:reply, {:error, %{error: reason}}, socket}
      _ -> {:reply, {:error, %{error: "not logged in"}}, socket}
    end
  end

  def handle_emote(emote, socket) do
    user = socket.assigns[:user]
    owner = socket.assigns[:owner]
    now = System.monotonic_time(:millisecond)

    cond do
      not (is_binary(emote) and emote in @emotes) ->
        {:reply, {:error, %{error: "unknown emote"}}, socket}

      is_nil(user) or not is_binary(owner) ->
        {:reply, {:error, %{error: "not logged in"}}, socket}

      not emote_throttle_open?(socket.assigns[:last_emote_at], now) ->
        {:reply, {:error, %{error: "emote ignored"}}, socket}

      true ->
        broadcast(socket, "emote", %{
          name: user.username,
          emote: emote,
          at: System.system_time(:millisecond)
        })

        {:reply, :ok, assign(socket, :last_emote_at, now)}
    end
  end

  def sleep(socket) do
    with_user(socket, fn owner, username ->
      case SleepVotes.request(owner, username) do
        {:ok, result} -> {:reply, {:ok, %{result: result}}, socket}
        {:error, reason} -> {:reply, {:error, %{error: reason}}, socket}
      end
    end)
  end

  def skip_to_night(socket) do
    with_user(socket, fn _owner, _username ->
      if DayNight.phase(WorldClock.snapshot().cycle_time_ms) == :day do
        WorldClock.skip_to_night()
        {:reply, {:ok, %{result: :skipped}}, socket}
      else
        {:reply, {:error, %{error: "it is already night"}}, socket}
      end
    end)
  end

  def sleep_vote(socket, decision) do
    with_user(socket, fn owner, username ->
      action = if decision == "accept", do: :accept, else: :decline

      case SleepVotes.vote(owner, username, action) do
        {:ok, _result} -> {:reply, :ok, socket}
        {:error, reason} -> {:reply, {:error, %{error: reason}}, socket}
      end
    end)
  end

  defp emote_throttle_open?(nil, _now), do: true
  defp emote_throttle_open?(last, now), do: now - last >= @min_emote_interval_ms
end
