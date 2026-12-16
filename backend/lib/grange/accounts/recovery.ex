defmodule Grange.Accounts.Recovery do
  @moduledoc """
  Email verification and password reset flows for `Grange.Accounts`.
  """

  import Ecto.Query

  alias Grange.{Accounts, AuthToken, Mailer, Repo, Session, User}
  alias Grange.Accounts.Passwords

  @doc "Issues and mails a verification link. Best-effort: returns the send result."
  @spec send_verification_email(User.t()) :: :ok | {:error, term()}
  def send_verification_email(%User{} = user) do
    user.id
    |> AuthToken.issue(:verify_email)
    |> then(&Mailer.deliver(Mailer.verification_email(user.email, &1)))
  end

  @doc "Issues and mails a password reset link."
  @spec send_password_reset_email(User.t()) :: :ok | {:error, term()}
  def send_password_reset_email(%User{} = user) do
    user.id
    |> AuthToken.issue(:reset_password)
    |> then(&Mailer.deliver(Mailer.password_reset_email(user.email, &1)))
  end

  @doc "Consumes a verification token, stamping the account verified."
  @spec verify_email(term()) :: {:ok, User.t()} | {:error, String.t()}
  def verify_email(token) do
    case AuthToken.consume(token, :verify_email) do
      {:ok, user_id} ->
        case Accounts.find_by_id(user_id) do
          nil -> {:error, "account not found"}
          user -> {:ok, mark_verified(user)}
        end

      :error ->
        {:error, "this verification link is invalid or expired"}
    end
  end

  @doc """
  Re-sends a verification link for an unverified address.

  Always resolves `:ok`, whether or not the address exists or is already
  verified, so the endpoint cannot be used to enumerate accounts.
  """
  @spec resend_verification(term()) :: :ok
  def resend_verification(email) do
    case Accounts.find_by_email(email) do
      %User{email_verified_at: nil} = user -> _ = send_verification_email(user)
      _ -> :ok
    end

    :ok
  end

  @doc """
  Starts a password reset, uniformly and without revealing whether the address
  is registered.
  """
  @spec request_password_reset(term()) :: :ok
  def request_password_reset(email) do
    case Accounts.find_by_email(email) do
      nil -> :ok
      user -> _ = send_password_reset_email(user)
    end

    :ok
  end

  @doc """
  Completes a reset. Validates the new password before burning the token so a
  too-short entry does not cost the user their link, then clears every session
  so anyone holding the old password is signed out everywhere.
  """
  @spec reset_password(term(), term()) :: {:ok, User.t()} | {:error, String.t()}
  def reset_password(token, password) do
    with :ok <- Passwords.validate(password),
         {:ok, user_id} <- consume_reset_token(token),
         {:ok, user} <- require_user(user_id) do
      update_password(user, password)
    end
  end

  defp consume_reset_token(token) do
    case AuthToken.consume(token, :reset_password) do
      {:ok, user_id} -> {:ok, user_id}
      :error -> {:error, "this reset link is invalid or expired"}
    end
  end

  defp require_user(user_id) do
    case Accounts.find_by_id(user_id) do
      nil -> {:error, "account not found"}
      user -> {:ok, user}
    end
  end

  defp mark_verified(%User{email_verified_at: nil} = user) do
    user
    |> Ecto.Changeset.change(email_verified_at: DateTime.utc_now())
    |> Repo.update!()
  end

  defp mark_verified(%User{} = user), do: user

  defp update_password(%User{} = user, password) do
    # Only the hash is stored; a database leak cannot reveal the password.
    user
    |> Ecto.Changeset.change(password_hash: Passwords.hash(password))
    |> Repo.update!()

    Repo.delete_all(from(s in Session, where: s.user_id == ^user.id))
    {:ok, user}
  end
end
