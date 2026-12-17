defmodule Grange.Accounts do
  @moduledoc """
  Accounts and sessions, persisted in the database.

  Validation messages match the previous in-memory implementation so the SPA
  and tests see the same contract. Session tokens are handed to the client as
  opaque strings; only a SHA-256 hash is stored, so a database leak cannot be
  replayed.
  """

  import Ecto.Query

  alias Grange.Accounts.{Passwords, Recovery}
  alias Grange.{AuthToken, Repo, Session, User}

  @username_re ~r/^[a-zA-Z0-9_-]{3,32}$/
  @email_re ~r/^[^\s@]+@[^\s@]+\.[^\s@]+$/
  @token_bytes 32
  @ttl_seconds 30 * 24 * 60 * 60
  @lobby_topic "lobby"
  # Admins are seeded with a balance large enough to read as "unlimited" for
  # any in-game price; debits against it are ignored (see apply_balance_delta/2).
  @admin_balance 1_000_000_000

  @spec register(map()) :: {:ok, User.t()} | {:error, String.t()}
  def register(attrs) do
    username = attrs |> fetch(:username) |> String.trim()
    email = attrs |> fetch(:email) |> String.trim() |> String.downcase()
    password = fetch(attrs, :password)

    with :ok <- validate_username(username),
         :ok <- validate_email(email),
         :ok <- Passwords.validate(password),
         :ok <- ensure_unique_username(username) do
      insert_user(username, email, password)
    end
  end

  @spec authenticate(String.t(), String.t()) ::
          {:ok, User.t()} | {:error, String.t() | :unverified}
  def authenticate(username, password) do
    case Repo.get_by(User, username: username) do
      nil ->
        # Hash anyway so a missing account takes the same time as a wrong password.
        _ = Passwords.hash(password)
        {:error, "invalid username or password"}

      %User{} = user ->
        cond do
          not Argon2.verify_pass(password, user.password_hash) ->
            {:error, "invalid username or password"}

          is_nil(user.email_verified_at) ->
            {:error, :unverified}

          true ->
            {:ok, user}
        end
    end
  end

  @spec create_session(String.t()) :: String.t()
  def create_session(user_id) do
    token = :crypto.strong_rand_bytes(@token_bytes) |> Base.url_encode64(padding: false)

    %Session{
      token_hash: hash_token(token),
      user_id: user_id,
      expires_at: DateTime.add(DateTime.utc_now(), @ttl_seconds, :second)
    }
    |> Repo.insert!()

    token
  end

  @spec resolve_token(String.t() | nil) :: {:ok, User.t()} | :error
  def resolve_token(token) when token in [nil, ""], do: :error

  def resolve_token(token) do
    case Repo.get(Session, hash_token(token)) do
      nil -> :error
      session -> resolve_session(session)
    end
  end

  @spec destroy_session(String.t() | nil) :: :ok
  def destroy_session(token) when token in [nil, ""], do: :ok

  def destroy_session(token) do
    Repo.delete_all(from(s in Session, where: s.token_hash == ^hash_token(token)))
    :ok
  end

  @spec list_users() :: [User.t()]
  def list_users, do: Repo.all(from(u in User, order_by: u.username))

  @spec apply_balance_delta(String.t(), integer()) ::
          {:ok, non_neg_integer()} | {:error, String.t()}
  def apply_balance_delta(user_id, delta) when is_integer(delta) do
    case Repo.get(User, user_id) do
      nil ->
        {:error, "unknown user"}

      %User{is_admin: true} = user when delta < 0 ->
        # Admins draw on effective infinity: a debit never lowers the balance.
        {:ok, user.balance}

      %User{} = user ->
        # Spend/earn delta, clamped at zero so a balance can never go negative.
        balance = max(0, user.balance + delta)
        user |> Ecto.Changeset.change(balance: balance) |> Repo.update!()
        {:ok, balance}
    end
  end

  def apply_balance_delta(_user_id, _delta), do: {:error, "delta must be an integer"}

  @doc """
  Registers an account and promotes it to admin.

  Admins are handed the whole item catalog by the SPA and are given a balance
  large enough to be effectively unlimited. Used by `mix grange.create_admin`.
  """
  @spec register_admin(map()) :: {:ok, User.t()} | {:error, String.t()}
  def register_admin(attrs) do
    case register(attrs) do
      {:ok, user} -> promote(user, nil)
      {:error, reason} -> {:error, reason}
    end
  end

  @doc "Promotes an existing account to admin by username."
  @spec grant_admin(String.t()) :: {:ok, User.t()} | {:error, String.t()}
  def grant_admin(username), do: grant_admin(username, nil)

  @doc """
  Promotes an existing account to admin, optionally resetting its password so
  the operator always ends up with a login they know.
  """
  @spec grant_admin(String.t(), String.t() | nil) :: {:ok, User.t()} | {:error, String.t()}
  def grant_admin(username, password) do
    with :ok <- validate_optional_password(password) do
      case Repo.get_by(User, username: username) do
        nil -> {:error, "unknown user"}
        %User{} = user -> promote(user, password)
      end
    end
  end

  @doc """
  True when the given account id belongs to a current administrator.

  Callers should use this instead of trusting an `is_admin` value copied onto a
  socket, token, or client payload.
  """
  @spec admin?(String.t() | nil) :: boolean()
  def admin?(user_id) when is_binary(user_id) do
    Repo.exists?(from(u in User, where: u.id == ^user_id and u.is_admin == true))
  end

  def admin?(_user_id), do: false

  @doc "Marks the corn maze treasure chest as claimed for `user_id`."
  @spec claim_maze_chest(String.t()) :: :ok | {:error, :already_claimed}
  def claim_maze_chest(user_id) when is_binary(user_id) do
    {count, _} =
      from(u in User, where: u.id == ^user_id and u.maze_chest_claimed == false)
      |> Repo.update_all(set: [maze_chest_claimed: true])

    if count == 1, do: :ok, else: {:error, :already_claimed}
  end

  @spec reset() :: :ok
  def reset do
    Repo.delete_all(AuthToken)
    Repo.delete_all(Session)
    Repo.delete_all(User)
    :ok
  end

  @spec find_by_email(String.t()) :: User.t() | nil
  def find_by_email(email) do
    normalized = normalize_email(email)

    from(u in User,
      where: u.email == ^normalized,
      order_by: [asc: u.inserted_at, asc: u.id],
      limit: 1
    )
    |> Repo.one()
  end

  @spec list_by_email(String.t()) :: [User.t()]
  def list_by_email(email) do
    normalized = normalize_email(email)

    from(u in User,
      where: u.email == ^normalized,
      order_by: [asc: u.inserted_at, asc: u.id]
    )
    |> Repo.all()
  end

  @spec find_by_id(String.t()) :: User.t() | nil
  def find_by_id(user_id), do: Repo.get(User, user_id)

  @doc "Issues and mails a verification link. Best-effort: returns the send result."
  @spec send_verification_email(User.t()) :: :ok | {:error, term()}
  defdelegate send_verification_email(user), to: Recovery

  @doc "Issues and mails a password reset link."
  @spec send_password_reset_email(User.t()) :: :ok | {:error, term()}
  defdelegate send_password_reset_email(user), to: Recovery

  @doc "Consumes a verification token, stamping the account verified."
  @spec verify_email(term()) :: {:ok, User.t()} | {:error, String.t()}
  defdelegate verify_email(token), to: Recovery

  @doc """
  Re-sends a verification link for an unverified address.

  Always resolves `:ok`, whether or not the address exists or is already
  verified, so the endpoint cannot be used to enumerate accounts.
  """
  @spec resend_verification(term()) :: :ok
  defdelegate resend_verification(email), to: Recovery

  @doc """
  Starts a password reset, uniformly and without revealing whether the address
  is registered.
  """
  @spec request_password_reset(term()) :: :ok
  defdelegate request_password_reset(email), to: Recovery

  @doc """
  Completes a reset. Validates the new password before burning the token so a
  too-short entry does not cost the user their link, then clears every session
  so anyone holding the old password is signed out everywhere.
  """
  @spec reset_password(term(), term()) :: {:ok, User.t()} | {:error, String.t()}
  defdelegate reset_password(token, password), to: Recovery

  defp normalize_email(email), do: email |> to_string() |> String.trim() |> String.downcase()

  defp resolve_session(session) do
    if DateTime.compare(DateTime.utc_now(), session.expires_at) == :lt do
      case Repo.get(User, session.user_id) do
        nil -> :error
        user -> {:ok, user}
      end
    else
      Repo.delete(session)
      :error
    end
  end

  defp insert_user(username, email, password) do
    attrs = %{username: username, email: email, password_hash: Passwords.hash(password)}

    case %User{id: User.id()} |> User.changeset(attrs) |> Repo.insert() do
      {:ok, user} ->
        broadcast_players()
        {:ok, user}

      {:error, changeset} ->
        {:error, error_message(changeset)}
    end
  end

  # Grants admin rights and tops the balance up to the admin floor. Promotion
  # only ever raises the balance, so promoting an account never takes money away.
  # A password, when given, is rehashed and stored so the login is known. The
  # account is marked verified because promotion is an operator action and the
  # resulting admin must be able to sign in immediately.
  defp promote(user, password) do
    balance = max(user.balance, @admin_balance)
    verified_at = user.email_verified_at || DateTime.utc_now()

    changes =
      if password do
        %{
          is_admin: true,
          balance: balance,
          password_hash: Passwords.hash(password),
          email_verified_at: verified_at
        }
      else
        %{is_admin: true, balance: balance, email_verified_at: verified_at}
      end

    case user |> Ecto.Changeset.change(changes) |> Repo.update() do
      {:ok, user} -> {:ok, user}
      {:error, changeset} -> {:error, error_message(changeset)}
    end
  end

  defp error_message(changeset) do
    changeset.errors
    |> Enum.map_join(", ", fn {_field, {message, _opts}} -> message end)
  end

  defp ensure_unique_username(username) do
    if Repo.exists?(from(u in User, where: u.username == ^username)) do
      {:error, "that username is taken"}
    else
      :ok
    end
  end

  defp validate_optional_password(nil), do: :ok
  defp validate_optional_password(password), do: Passwords.validate(password)

  defp validate_username(username) do
    if Regex.match?(@username_re, username) do
      :ok
    else
      {:error, "username must be 3-32 characters (letters, numbers, _ or -)"}
    end
  end

  defp validate_email(email) do
    if Regex.match?(@email_re, email) and byte_size(email) <= 254 do
      :ok
    else
      {:error, "a valid email address is required"}
    end
  end

  defp fetch(attrs, key) when is_map(attrs) do
    Map.get(attrs, to_string(key)) || Map.get(attrs, key) || ""
  end

  defp hash_token(token), do: :crypto.hash(:sha256, token) |> Base.encode16(case: :lower)

  defp broadcast_players do
    players = list_users() |> Enum.map(&%{name: &1.username})
    GrangeWeb.Endpoint.broadcast(@lobby_topic, "players", %{players: players})
  end
end
