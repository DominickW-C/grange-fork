defmodule Grange.Accounts.Passwords do
  @moduledoc """
  Password validation and Argon2 hashing helpers shared across account modules.
  """

  @min_password 8

  @spec validate(term()) :: :ok | {:error, String.t()}
  def validate(password) when is_binary(password) do
    if String.length(password) >= @min_password do
      :ok
    else
      {:error, "password must be at least #{@min_password} characters"}
    end
  end

  def validate(_password), do: {:error, "password must be a string"}

  @spec hash(term()) :: String.t()
  def hash(password), do: Argon2.hash_pwd_salt(to_string(password), hash_opts())

  # Read from app config instead of Mix.env() so releases (where Mix is not
  # available at runtime) don't crash on register/login.
  defp hash_opts do
    Application.get_env(:grange, :argon2_opts, [])
  end
end
